import { expect, test } from "@playwright/test";

import { adminClient } from "./support/env";
import { loadRunState, updateRunState } from "./support/identities";
import { answerYesNo, signIn, signOut, tickOption } from "./support/ui";

/**
 * Stage 1 — a new ministry registers itself, starts the inquiry, leaves,
 * comes back, and submits. Every save is checked in the database, not only in
 * the UI.
 */
test.describe.serial("ministry registration and inquiry", () => {
  test("registration validates input and creates the ministry's records", async ({
    page,
  }) => {
    const state = loadRunState();
    const { ministry } = state;

    await page.goto("/register");

    // Invalid input is refused before anything is created.
    await page.locator("#email").fill("not-an-email");
    await page.locator("#password").fill("short");
    await page.locator("#confirmPassword").fill("different");
    await page.locator("#organizationLegalName").fill("X");
    await page.locator("#ein").fill("123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/register/);

    await page.locator("#email").fill(ministry.email);
    await page.locator("#password").fill(ministry.password);
    await page.locator("#confirmPassword").fill(ministry.password);
    await page.locator("#organizationLegalName").fill(ministry.organizationName);
    await page.locator("#ein").fill(ministry.ein);
    await page.getByRole("button", { name: "Create account" }).click();

    await page.waitForURL(/\/portal/, { timeout: 45_000 });

    // Nothing is under review yet: the portal sends the new ministry to its inquiry.
    await expect(page.getByRole("link", { name: "Start your inquiry" })).toHaveAttribute(
      "href",
      "/portal/inquiry",
    );
    await expect(page.getByText("Inquiry under review")).toHaveCount(0);

    const admin = adminClient();
    const { data: org } = await admin
      .from("organizations")
      .select("id, legal_name, ein, library_visible")
      .eq("legal_name", ministry.organizationName)
      .single();
    expect(org?.ein).toBe(ministry.ein);
    expect(org?.library_visible).toBeFalsy();

    const { data: application } = await admin
      .from("applications")
      .select("id, status")
      .eq("organization_id", org!.id)
      .single();
    expect(application?.status).toBe("inquiry_submitted");

    updateRunState({
      applicationId: application!.id,
      organizationId: org!.id,
    });
  });

  test("a duplicate email cannot register a second organisation", async ({
    page,
  }) => {
    const { ministry } = loadRunState();
    await signOut(page);
    await page.goto("/register");
    await page.locator("#email").fill(ministry.email);
    await page.locator("#password").fill(ministry.password);
    await page.locator("#confirmPassword").fill(ministry.password);
    await page.locator("#organizationLegalName").fill("Duplicate Org");
    await page.locator("#ein").fill("98-7654321");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/already exists|already registered|sign in/i).first()).toBeVisible({
      timeout: 30_000,
    });

    const { count } = await adminClient()
      .from("organizations")
      .select("id", { count: "exact", head: true })
      .eq("legal_name", "Duplicate Org");
    expect(count ?? 0).toBe(0);
  });

  test("a registration that cannot be completed leaves nothing behind", async ({ page }) => {
    // A new email with an EIN that is already registered: the account Supabase
    // creates first must be removed again, and the page must not show the
    // database's error.
    const { ministry, runId } = loadRunState();
    const email = `e2e-unfinished-${runId}@example.test`;
    const organizationName = `E2E Unfinished Registration ${runId}`;
    await signOut(page);
    await page.goto("/register");
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(ministry.password);
    await page.locator("#confirmPassword").fill(ministry.password);
    await page.locator("#organizationLegalName").fill(organizationName);
    await page.locator("#ein").fill(ministry.ein);
    await page.getByRole("button", { name: "Create account" }).click();

    // Shown inline and as a toast.
    await expect(page.getByText(/couldn.t finish creating your account, and nothing was saved/i).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(/duplicate key|constraint|violates/i)).toHaveCount(0);
    await expect(page).toHaveURL(/\/register/);

    const admin = adminClient();
    const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
    expect(users.users.filter((user) => user.email === email)).toHaveLength(0);
    const { count } = await admin
      .from("organizations")
      .select("id", { count: "exact", head: true })
      .eq("legal_name", organizationName);
    expect(count ?? 0).toBe(0);
  });

  test("inquiry draft saves step by step and resumes after sign-out", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.ministry, "/portal/inquiry");
    await expect(page).toHaveURL(/\/portal\/inquiry/);

    // Step 1 — Organization Identity
    await expect(page.locator('[name="legal_name"]')).toHaveValue(
      state.ministry.organizationName,
    );
    await page.locator('[name="year_founded"]').fill("1776");
    await page.locator('[name="state_of_incorporation"]').selectOption("Minnesota");
    await page.locator('[name="entity_type"]').selectOption("501(c)(3)");
    await page.locator('[name="geographic_scope"]').selectOption("National");
    await page.locator('[name="website_url"]').fill("not a url");
    await tickOption(page, "Discipleship");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Enter a valid URL.").first()).toBeVisible();

    await page.locator('[name="website_url"]').fill("https://example.org");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 2 of 6/)).toBeVisible();

    // Step 2 — Leadership
    await page.locator('[name="lead_name"]').fill("E2E Lead Leader");
    await page.locator('[name="years_in_role"]').fill("6");
    await page.locator('[name="theological_education"]').selectOption("Certificate");
    await page.locator('[name="ordination_status"]').selectOption("Not ordained");
    await page.locator('[name="board_size"]').fill("5");
    await page.locator('[name="board_compensated"]').selectOption("None compensated");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 3 of 6/)).toBeVisible();

    // The draft is in the database before the ministry ever submits.
    const admin = adminClient();
    const { data: draft } = await admin
      .from("inquiry_responses")
      .select("lead_name, years_in_role, submitted_at")
      .eq("application_id", state.applicationId!)
      .single();
    expect(draft?.lead_name).toBe("E2E Lead Leader");
    expect(draft?.submitted_at).toBeNull();

    // Interrupted session: the ministry is signed out mid-application.
    await signOut(page);
    await page.goto("/portal/inquiry");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fportal%2Finquiry/);

    // …and resumes with everything it saved.
    await signIn(page, state.ministry, "/portal/inquiry");
    await expect(page.locator('[name="year_founded"]')).toHaveValue("1776");
    await expect(page.locator('[name="state_of_incorporation"]')).toHaveValue(
      "Minnesota",
    );
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator('[name="lead_name"]')).toHaveValue("E2E Lead Leader");
  });

  test("inquiry submits and becomes read-only", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.ministry, "/portal/inquiry");

    // Steps 1–2 already saved; walk forward.
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 2 of 6/)).toBeVisible();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 3 of 6/)).toBeVisible();

    // Step 3 — Theological Foundation
    await page.locator('[name="denomination"]').selectOption("Non-denominational");
    await page.locator('[name="scripture_position"]').selectOption("Inerrant");
    await page.locator('[name="gospel_clarity"]').selectOption(
      "Faith alone in Christ alone",
    );
    await page.locator('[name="baptism_position"]').selectOption("Believer baptism only");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 4 of 6/)).toBeVisible();

    // Step 4 — Financials
    await page.locator('[name="annual_revenue_range"]').selectOption("$100K–$500K");
    await tickOption(page, "Individual donors");
    await page.locator('[name="files_990"]').selectOption("Yes");
    await page.locator('[name="audit_level"]').selectOption("Review only");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 5 of 6/)).toBeVisible();

    // Step 5 — Fruit & Reach
    await page.locator('[name="annual_reach"]').fill("240");
    await page.locator('[name="key_metric"]').fill("Disciple-making groups started");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 6 of 6/)).toBeVisible();

    // Step 6 — Discernment & Submit: attestations are required.
    await page
      .locator('[name="funding_rationale"]')
      .fill("E2E test rationale: expanding a volunteer training cohort.");
    await answerYesNo(page, "Legal Action", "No");
    await page.getByRole("button", { name: "Submit Inquiry" }).click();
    await expect(
      page.getByText(/must confirm the information is accurate/i).first(),
    ).toBeVisible();

    await tickOption(page, "All information provided is accurate");
    await tickOption(page, "I understand that SAVE will contact references");
    await page.getByRole("button", { name: "Submit Inquiry" }).click();
    await expect(page.getByText(/submitted/i).first()).toBeVisible({
      timeout: 30_000,
    });

    const { data: submitted } = await adminClient()
      .from("inquiry_responses")
      .select("submitted_at, annual_reach, key_metric")
      .eq("application_id", state.applicationId!)
      .single();
    expect(submitted?.submitted_at).not.toBeNull();
    expect(submitted?.annual_reach).toBe(240);

    await page.goto("/portal/inquiry");
    await expect(page.getByText(/read-only/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit Inquiry" })).toHaveCount(0);

    await page.goto("/portal");
    await expect(page.getByText("Inquiry under review")).toBeVisible();
    await expect(page.getByRole("link", { name: /your inquiry/i })).toHaveCount(0);
  });
});

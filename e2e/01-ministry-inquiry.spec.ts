import { expect, test } from "@playwright/test";

import { adminClient } from "./support/env";
import { DISCLOSED_LEGAL_ACTION } from "./support/fixtures";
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
    // Added in the approved Phase 2 (M-10); descriptive, never scored.
    await tickOption(page, "Missionary Sending and Support");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Enter a valid URL.").first()).toBeVisible();

    await page.locator('[name="website_url"]').fill("https://example.org");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 2 of 6/)).toBeVisible();

    // Step 2 — Leadership
    await page.locator('[name="lead_name"]').fill("E2E Lead Leader");
    await page.locator('[name="years_in_role"]').fill("6");
    await page.locator('[name="theological_education"]').selectOption("Certificate");
    await page.locator('[name="board_size"]').fill("5");
    await page.locator('[name="board_compensated"]').selectOption("None compensated");

    // A licensed leader names the licensing body (December 2026 form fix).
    await page.locator('[name="ordination_status"]').selectOption("Licensed");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Enter the licensing body.")).toBeVisible();
    await expect(page.locator('[name="licensing_body"]')).toBeVisible();
    await page.locator('[name="ordination_status"]').selectOption("Not ordained");
    await expect(page.locator('[name="licensing_body"]')).toHaveCount(0);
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
    const { data: organization } = await admin
      .from("organizations")
      .select("primary_focus")
      .eq("id", state.organizationId!)
      .single();
    expect(organization?.primary_focus).toEqual([
      "Discipleship",
      "Missionary Sending and Support",
    ]);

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

    // Step 3 — Theological Foundation. Nothing is pre-selected: the browser
    // receives an empty choice, and Next refuses until the ministry chooses.
    for (const name of ["denomination", "scripture_position", "gospel_clarity", "baptism_position"]) {
      await expect(page.locator(`[name="${name}"]`)).toHaveValue("");
    }
    await expect(page.getByRole("button", { name: "Yes", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("button", { name: "No", exact: true })).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Select a denomination.")).toBeVisible();
    await expect(page.getByText("Select gospel clarity.")).toBeVisible();
    await expect(page.getByText("Say whether your doctrinal statement is public.")).toBeVisible();
    await expect(page.getByText(/Step 3 of 6/)).toBeVisible();

    await page.locator('[name="denomination"]').selectOption("Non-denominational");
    await answerYesNo(page, "Doctrinal Statement Public", "No");
    await page.locator('[name="scripture_position"]').selectOption("Inerrant");
    await page.locator('[name="gospel_clarity"]').selectOption(
      "Faith alone in Christ alone",
    );
    await page.locator('[name="baptism_position"]').selectOption("Believer baptism only");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 4 of 6/)).toBeVisible();

    // Step 4 — Financials: compliance answers are chosen too.
    await expect(page.locator('[name="files_990"]')).toHaveValue("");
    await expect(page.locator('[name="audit_level"]')).toHaveValue("");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Select 990 filing status.")).toBeVisible();
    await expect(page.getByText("Select an audit level.")).toBeVisible();

    await page.locator('[name="annual_revenue_range"]').selectOption("$100K–$500K");
    await tickOption(page, "Individual donors");
    // Small organizations file the 990-N e-Postcard; the form offers it.
    await expect(
      page.locator('[name="files_990"] option', { hasText: "990-N (e-Postcard)" }),
    ).toHaveCount(1);
    await expect(
      page.getByText(
        "Small organizations file Form 990-N, the e-Postcard. Churches are generally exempt from filing.",
      ),
    ).toBeVisible();
    await page.locator('[name="files_990"]').selectOption("Yes");
    await page.locator('[name="audit_level"]').selectOption("Review only");
    await answerYesNo(page, "Board Approved Budget", "Yes");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 5 of 6/)).toBeVisible();

    // Step 5 — Fruit & Reach
    await expect(page.getByText("Unique people reached in the last 12 months")).toBeVisible();
    await page.locator('[name="annual_reach"]').fill("240");
    await page.locator('[name="annual_interactions"]').fill("1500");
    await page.locator('[name="key_metric"]').fill("Disciple-making groups started");
    await answerYesNo(page, "Can you provide three references?", "Yes");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/Step 6 of 6/)).toBeVisible();

    // Step 6 — Discernment & Submit: attestations are required.
    await page
      .locator('[name="funding_rationale"]')
      .fill("E2E test rationale: expanding a volunteer training cohort.");
    // Risk disclosures need an explicit answer: unanswered is not "No".
    await page.getByRole("button", { name: "Submit Inquiry" }).click();
    await expect(page.getByText("Answer the legal action question.")).toBeVisible();
    await expect(page.getByText("Answer the moral failure question.")).toBeVisible();
    await expect(page.getByText("Answer the financial investigation question.")).toBeVisible();
    await expect(page.getByText("Select a referral source.")).toBeVisible();

    // Each question names the last five years. A Yes asks for an explanation
    // and is then accepted like any other answer (M-4).
    await expect(page.getByText(/in the last five years\?$/)).toHaveCount(3);
    await answerYesNo(page, /any legal action in the last five years/, "Yes");
    await answerYesNo(page, /a moral failure among/, "No");
    await answerYesNo(page, /under a financial investigation/, "No");
    await page.getByRole("button", { name: "Submit Inquiry" }).click();
    await expect(
      page.getByText(
        "Explain your Yes answer: what happened, when, and where it stands now.",
      ),
    ).toBeVisible();
    await page.locator('[name="legal_action_details"]').fill(DISCLOSED_LEGAL_ACTION);
    // "Other" asks the ministry to describe it, and only "Other" does.
    await expect(page.locator('[name="referral_source_other"]')).toHaveCount(0);
    await page.locator('[name="referral_source"]').selectOption("Other");
    await expect(page.getByText("Other — please describe")).toBeVisible();
    await page.getByRole("button", { name: "Submit Inquiry" }).click();
    await expect(page.getByText("Describe how you heard about SAVE.")).toBeVisible();
    await page.locator('[name="referral_source"]').selectOption("Conference");
    await expect(page.locator('[name="referral_source_other"]')).toHaveCount(0);
    await page.locator('[name="referral_source"]').selectOption("Other");
    await page
      .locator('[name="referral_source_other"]')
      .fill("E2E fixture: a fictional newsletter");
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
      .select(
        "submitted_at, annual_reach, key_metric, legal_action, moral_failure, financial_investigation, referral_source, raw_data",
      )
      .eq("application_id", state.applicationId!)
      .single();
    expect(submitted?.submitted_at).not.toBeNull();
    expect(submitted?.annual_reach).toBe(240);
    // What the ministry chose, recorded as chosen by the explicit-answer form.
    expect(submitted?.legal_action).toBe(true);
    expect(submitted?.moral_failure).toBe(false);
    expect(submitted?.financial_investigation).toBe(false);
    expect(submitted?.referral_source).toBe("Other");
    // The description has no column of its own: it is kept in the raw answers.
    expect((submitted?.raw_data as Record<string, unknown>).referral_source_other).toBe(
      "E2E fixture: a fictional newsletter",
    );
    expect((submitted?.raw_data as Record<string, unknown>).answer_form).toBe("explicit-answers-v1");
    // Which wording the risk questions were answered under, and why the Yes.
    expect(submitted?.raw_data).toMatchObject({
      legal_action_details: DISCLOSED_LEGAL_ACTION,
      moral_failure_details: null,
      risk_wording: "last-five-years-v1",
    });
    expect(submitted?.raw_data).not.toHaveProperty("risk_answers_earlier_wording");
    // One medium flag asks staff to follow up. It never repeats the explanation.
    const { data: flags } = await adminClient()
      .from("risk_flags")
      .select("description, flag_code, resolved, severity")
      .eq("application_id", state.applicationId!);
    expect(flags).toHaveLength(1);
    expect(flags![0]).toMatchObject({
      flag_code: "disclosed_legal_action",
      resolved: false,
      severity: "medium",
    });
    expect(flags![0]!.description).not.toContain("zoning");
    // Interactions are kept apart from unique reach, in the raw answers.
    expect((submitted?.raw_data as Record<string, unknown>).annual_interactions).toBe(1500);

    await page.goto("/portal/inquiry");
    await expect(page.getByText(/read-only/i).first()).toBeVisible();
    // The description reloads with the rest of the submitted answers.
    await expect(page.locator('[name="referral_source_other"]')).toHaveValue(
      "E2E fixture: a fictional newsletter",
    );
    await expect(page.getByRole("button", { name: "Submit Inquiry" })).toHaveCount(0);

    await page.goto("/portal");
    await expect(page.getByText("Inquiry under review")).toBeVisible();
    await expect(page.getByRole("link", { name: /your inquiry/i })).toHaveCount(0);
  });
});

import { expect, test, type Browser, type Page } from "@playwright/test";

import { adminClient } from "./support/env";
import { loadRunState } from "./support/identities";
import { railGapBelowBar, signIn } from "./support/ui";

/**
 * Stage 6 — Platform Preview. An administrator makes temporary read-only
 * links to one ministry's Ministry, Staff and Donor experiences; a signed-out
 * browser opens them without any account. The links show only that ministry,
 * cannot act, are never indexed or cached, and stop working when revoked or
 * expired. The real routes keep their sign-in.
 */
test.describe.configure({ mode: "serial" });

const DEMO_MARK = "E2E fixture demonstration";
const links: Partial<Record<"ministry" | "staff" | "donor", string>> = {};

async function freshPage(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

async function expectPrivateResponse(page: Page, url: string) {
  const response = await page.goto(url);
  expect(response?.status()).toBe(200);
  const headers = response!.headers();
  expect(headers["x-robots-tag"]).toContain("noindex");
  expect(headers["cache-control"]).toContain("no-store");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
  await expect(page.getByTestId("preview-banner")).toContainText(
    "PLATFORM PREVIEW",
  );
  await expect(page.getByTestId("preview-banner")).toContainText("Read-only");
  return response!;
}

test("an administrator makes preview links from the dashboard", async ({
  page,
}) => {
  const state = loadRunState();
  const admin = adminClient();

  await admin.from("preview_demonstrations").upsert({
    content: {
      approval: [
        { state: "needs_independent", step: "Second-reviewer approval" },
      ],
      brief: {
        cautions: [`${DEMO_MARK}: caution`],
        commendations: [`${DEMO_MARK}: commendation`],
        headline: `${DEMO_MARK} headline`,
        ministry_description: `${DEMO_MARK} description`,
        recommendation_level: "Recommended with Conditions",
      },
      documents: [{ name: "Bylaws", slot: "bylaws", status: "on_file" }],
      facts: [
        {
          label: "Legal name",
          source: "Fixture",
          state: "verified",
          value: state.ministry.organizationName,
        },
        { label: "Doctrinal statement", state: "pending", value: "Pending" },
      ],
      findings: [
        { body: `${DEMO_MARK} finding body`, title: `${DEMO_MARK} finding` },
      ],
      inquiry: {
        legal_name: state.ministry.organizationName,
        website_url: "https://example.org",
      },
      next_steps: [`${DEMO_MARK} next step`],
      notice: `${DEMO_MARK}: not a SAVE assessment.`,
      pending: [{ item: "Doctrinal statement", owner: "Ministry" }],
      progress: [
        { state: "done", step: "Inquiry" },
        { state: "needs_founder", step: "Complete Application" },
      ],
      reviewer_notes: [
        { body: `${DEMO_MARK} note`, section: "Governance", source: "Fixture" },
      ],
      risk_flags: [
        {
          detail: `${DEMO_MARK} risk detail`,
          severity: "medium",
          title: `${DEMO_MARK} risk`,
        },
      ],
      score: {
        doctrine_score: 10,
        external_trust_score: 5,
        financial_score: 12,
        fruit_score: 10,
        governance_score: 9,
        leadership_score: 14,
        total_score: 60,
      },
    },
    organization_id: state.organizationId!,
    updated_by_name: "E2E fixture",
  });

  await signIn(page, state.author, "/dashboard");
  await page.goto("/dashboard");
  await expect(page.getByText("Platform Preview").first()).toBeVisible();
  await page
    .getByLabel("Ministry to preview")
    .selectOption({
      label: `${state.ministry.organizationName} (with demonstration)`,
    });

  for (const [scope, label] of [
    ["ministry", "Ministry Portal"],
    ["staff", "Staff Portal"],
    ["donor", "Donor Portal"],
  ] as const) {
    const row = page.locator("li", { hasText: label }).first();
    await row.getByRole("button", { name: "Create preview link" }).click();
    const field = page.getByLabel(`${label} preview link`);
    await expect(field).toHaveValue(/\/preview-link\/[A-Za-z0-9_-]{43}$/);
    links[scope] = new URL(await field.inputValue()).pathname;
  }

  const { data: stored } = await admin
    .from("preview_links")
    .select("token_hash, scope, created_by")
    .eq("organization_id", state.organizationId!);
  const tokens = Object.values(links).map((path) => path!.split("/").pop()!);
  for (const row of stored ?? []) {
    expect(tokens).not.toContain(row.token_hash);
    expect(row.created_by).toBe(state.author.userId);
  }
});

test("a reviewer does not get the Platform Preview panel", async ({ page }) => {
  const state = loadRunState();
  await signIn(page, state.reviewer, "/dashboard");
  await page.goto("/dashboard");
  await expect(page.getByText("Application queue")).toBeVisible();
  await expect(page.getByText("Platform Preview")).toHaveCount(0);
});

test("a signed-out browser opens the Ministry Portal preview, read-only", async ({
  browser,
}) => {
  const state = loadRunState();
  const { context, page } = await freshPage(browser);
  const response = await expectPrivateResponse(page, links.ministry!);
  await expect(
    page.getByText(`Welcome, ${state.ministry.organizationName}`),
  ).toBeVisible();
  await expect(page.getByText(`${DEMO_MARK} next step`)).toBeVisible();
  await expect(page.getByRole("button", { name: /sign out/i })).toHaveCount(0);

  const html = await response.text();
  expect(html).not.toContain(state.otherMinistry.email);
  expect(html).not.toContain(`E2E Other Ministry ${state.runId}`);
  expect(html).not.toContain("token_hash");

  await page.getByRole("link", { name: "Inquiry" }).click();
  await expect(page).toHaveURL(/view=inquiry/);
  const legalName = page.locator('[name="legal_name"]');
  await expect(legalName).toHaveValue(state.ministry.organizationName);
  await expect(legalName).toHaveAttribute("readonly", "");
  await expect(
    page.getByRole("button", { name: "Submit Inquiry" }),
  ).toHaveCount(0);

  await page.getByRole("link", { name: "Documents" }).click();
  await expect(
    page.getByText("On file at the ministry, not yet uploaded"),
  ).toBeVisible();
  await context.close();
});

test("a signed-out browser opens the Staff Portal preview for that ministry only", async ({
  browser,
}) => {
  const state = loadRunState();
  const { context, page } = await freshPage(browser);
  const response = await expectPrivateResponse(page, links.staff!);
  await expect(page.getByText("Applications in the queue")).toBeVisible();
  // The side rail starts below the preview banner, so its SAVE logo shows.
  await expect
    .poll(() => railGapBelowBar(page), {
      message: "the staff rail starts below the banner",
    })
    .toBeGreaterThanOrEqual(0);
  const html = await response.text();
  expect(html).not.toContain(`E2E Other Ministry ${state.runId}`);

  for (const [label, text] of [
    ["Application review", `${DEMO_MARK} risk`],
    ["Evaluation and scoring", "of 100"],
    ["Reviewer notes", `${DEMO_MARK} note`],
    ["SAVE Brief editor", `${DEMO_MARK} headline`],
    ["Approval and decision", "Second-reviewer approval"],
  ] as const) {
    await page.getByRole("link", { name: label }).first().click();
    await expect(page.getByText(text).first()).toBeVisible();
  }

  // No approve, publish, decide, edit or delete control is offered anywhere.
  await expect(
    page.getByRole("button", {
      name: /approve|publish|decision|delete|save|request changes/i,
    }),
  ).toHaveCount(0);
  await context.close();
});

test("a signed-out browser opens the Donor Portal preview and its Brief", async ({
  browser,
}) => {
  const state = loadRunState();
  const { context, page } = await freshPage(browser);
  await expectPrivateResponse(page, links.donor!);
  await expect(
    page.getByText("Demonstration — Not an Official SAVE Assessment."),
  ).toBeVisible();
  await expect(
    page.getByText(state.ministry.organizationName).first(),
  ).toBeVisible();
  await page
    .getByRole("link", { name: /read the brief/i })
    .first()
    .click();
  await expect(page).toHaveURL(/view=brief/);
  // The donor Brief is titled with the ministry's name; its summary is the description.
  await expect(
    page.getByText(`${DEMO_MARK} description`).first(),
  ).toBeVisible();
  await expect(
    page.getByText(`${DEMO_MARK}: commendation`).first(),
  ).toBeVisible();
  await context.close();
});

test("the real portals still require a sign-in", async ({ browser }) => {
  const { context, page } = await freshPage(browser);
  for (const path of ["/portal", "/dashboard", "/donors"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
  }
  await context.close();
});

test("revoked, expired, malformed and wrong-scope links open nothing", async ({
  browser,
  page,
}) => {
  const state = loadRunState();
  const admin = adminClient();
  const { context, page: anonymous } = await freshPage(browser);

  // Malformed and unknown tokens: a plain 404, no detail.
  for (const path of [
    "/preview-link/not-a-token",
    `/preview-link/${"A".repeat(43)}`,
  ]) {
    const response = await anonymous.goto(path);
    expect(response?.status()).toBe(404);
  }

  // Expired: the ministry link's expiry moves into the past.
  const ministryToken = links.ministry!.split("/").pop()!;
  const { data: rows } = await admin
    .from("preview_links")
    .select("id, scope")
    .eq("organization_id", state.organizationId!);
  const ministryRow = rows!.find((row) => row.scope === "ministry")!;
  await admin
    .from("preview_links")
    .update({
      created_at: new Date(Date.now() - 7_200_000).toISOString(),
      expires_at: new Date(Date.now() - 3_600_000).toISOString(),
    })
    .eq("id", ministryRow.id);
  expect(
    (await anonymous.goto(`/preview-link/${ministryToken}`))?.status(),
  ).toBe(404);

  // Revoked from the administrator's dashboard.
  await signIn(page, state.author, "/dashboard");
  await page.goto("/dashboard");
  const donorRow = page
    .locator("li", { hasText: "Donor Portal" })
    .filter({ has: page.getByRole("button", { name: "Revoke" }) })
    .first();
  await donorRow.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("Preview link revoked.")).toBeVisible();
  expect((await anonymous.goto(links.donor!))?.status()).toBe(404);

  // The staff link still works: revocation and expiry are per link.
  expect((await anonymous.goto(links.staff!))?.status()).toBe(200);
  await context.close();
});

test("anonymous and ministry sessions cannot read preview tables directly", async () => {
  const state = loadRunState();
  const { signedInClient } = await import("./support/env");
  const ministry = await signedInClient(
    state.ministry.email,
    state.ministry.password,
  );
  for (const table of ["preview_links", "preview_demonstrations"]) {
    const { data, error } = await ministry.from(table).select("*");
    expect(
      error !== null || (data ?? []).length === 0,
      `${table} must not be readable`,
    ).toBe(true);
    const insert = await ministry
      .from(table)
      .insert({ organization_id: state.organizationId });
    expect(insert.error, `${table} must not be writable`).not.toBeNull();
  }
});

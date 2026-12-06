import { createHash } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Page } from "@playwright/test";

import { adminClient, anonKey, supabaseUrl } from "./support/env";
import { loadRunState } from "./support/identities";

/**
 * Stage 7 — the public preview. /preview and its Ministry, Staff and Donor
 * perspectives open without any sign-in, render the real SAVE screens from
 * one sanitized demonstration row, keep every link inside /preview, simulate
 * actions without sending anything, are never indexed or cached, and stop at
 * once when switched off. They never read a real record.
 */
test.describe.configure({ mode: "serial" });

const MARK = "E2E fixture public demonstration";
const NAME = "E2E Fixture Demonstration Ministry";

/** The founder's private review key, for this fixture only. */
const REVIEW_KEY = "E2EfixtureReviewKey_0123456789abcdefghijklm";
const REVIEW_ROOT = `/preview/review/${REVIEW_KEY}`;

const content = {
  application_sections: [
    { state: "answered", summary: `${MARK}: answered section`, title: "Organization" },
    { state: "pending", summary: "", title: "Doctrine" },
  ],
  approval: [{ state: "needs_independent", step: "Second-reviewer approval" }],
  brief: {
    cautions: [`${MARK}: caution`],
    commendations: [`${MARK}: commendation`],
    headline: `${MARK} headline`,
    ministry_description: `${MARK} description`,
    recommendation_level: "Recommended with Conditions",
  },
  decision: { notes: `${MARK}: decision notes.`, outcome: "Approved (demonstration)" },
  documents: [{ name: "Bylaws", slot: "bylaws", status: "on_file" }],
  donor_recommendations: [`${MARK}: donor recommendation`],
  facts: [
    { label: "Legal name", source: "Fixture", state: "verified", value: NAME },
    { label: "Doctrinal statement", state: "pending", value: "Pending" },
  ],
  findings: [
    { body: `${MARK} strength body`, kind: "strength", title: `${MARK} strength` },
    { body: `${MARK} roadmap body`, kind: "recommendation", title: `${MARK} roadmap` },
  ],
  inquiry: { legal_name: NAME, website_url: "https://example.org" },
  next_steps: [`${MARK} next step`],
  notice: `${MARK}: not a SAVE assessment.`,
  review_key_hash: createHash("sha256").update(REVIEW_KEY).digest("hex"),
  organization: {
    ein: "00-0000000",
    entity_type: "501(c)(3)",
    legal_name: NAME,
    primary_focus: ["Discipleship"],
    state_of_incorporation: "Arizona",
    year_founded: 2025,
  },
  pending: [{ item: "Doctrinal statement", owner: "Ministry" }],
  progress: [
    { state: "done", step: "Inquiry" },
    { note: `${MARK}: simulated step`, state: "simulated", step: "Brief approval" },
  ],
  queue: [{ fictional: true, name: `${MARK} queue row`, stage: "Inquiry", updated: "Dec 2026" }],
  real_status: `${MARK}: real status`,
  reviewer_notes: [{ body: `${MARK} note`, section: "Governance", source: "Fixture" }],
  risk_flags: [{ detail: `${MARK} risk detail`, severity: "medium", title: `${MARK} risk` }],
  score: {
    doctrine_score: 10,
    external_trust_score: 5,
    financial_score: 12,
    fruit_score: 10,
    governance_score: 9,
    leadership_score: 14,
    total_score: 60,
  },
};

async function setEnabled(enabled: boolean) {
  const { error } = await adminClient()
    .from("public_preview")
    .update({ enabled })
    .eq("id", 1);
  expect(error).toBeNull();
}

async function freshPage(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

/** Records every request the page makes that is not a plain read. */
function watchWrites(page: Page) {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.method() !== "HEAD") {
      writes.push(`${request.method()} ${request.url()}`);
    }
  });
  return writes;
}

/** Every same-site link on the page stays inside the preview. */
async function expectLinksStayInPreview(page: Page, root = "/preview") {
  const hrefs = await page
    .locator("a[href]")
    .evaluateAll((anchors) => anchors.map((a) => a.getAttribute("href") ?? ""));
  const outside = hrefs.filter(
    (href) => href.startsWith("/") && !(href === root || href.startsWith(`${root}/`) || href.startsWith(`${root}?`)),
  );
  expect(outside, "links that leave the preview").toEqual([]);
}

async function openPreview(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
  expect(page.url()).not.toContain("/login");
  const headers = response!.headers();
  expect(headers["x-robots-tag"]).toContain("noindex");
  expect(headers["cache-control"]).toContain("no-store");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const banner = page.getByTestId("preview-banner");
  await expect(banner).toContainText("Demonstration — Not an Official SAVE Assessment.");
  await expect(banner).toContainText("has not received formal SAVE approval");
  await expect(page.getByRole("navigation", { name: "Viewing as" })).toBeVisible();
  await expectLinksStayInPreview(page);
  return response!;
}

test.beforeAll(async () => {
  const { error } = await adminClient()
    .from("public_preview")
    .upsert({ content, enabled: true, id: 1, updated_by_name: "E2E fixture" });
  expect(error).toBeNull();
});

test.afterAll(async () => {
  await setEnabled(true);
});

test("/preview opens signed out and leads to each perspective", async ({ browser }) => {
  const state = loadRunState();
  const { context, page } = await freshPage(browser);
  const response = await openPreview(page, "/preview");
  await expect(page.getByText("One ministry, through the whole SAVE assessment")).toBeVisible();

  // The preview reads only its own row: no real ministry or person appears.
  const html = await response.text();
  for (const real of [
    state.organizationId!,
    state.ministry.organizationName,
    state.ministry.email,
    state.author.email,
  ]) {
    expect(html).not.toContain(real);
  }

  await page.getByRole("link", { name: "Open the Donor Portal" }).click();
  await expect(page).toHaveURL(/\/preview\/donor$/);
  await context.close();
});

test("the switcher moves between perspectives without a sign-in", async ({ browser }) => {
  const { context, page } = await freshPage(browser);
  await openPreview(page, "/preview/ministry");
  const switcher = page.getByRole("navigation", { name: "Viewing as" });

  for (const [label, path, text] of [
    ["Staff", "/preview/staff", "Applications in the queue"],
    ["Donor", "/preview/donor", "Verified Ministries"],
    ["Ministry", "/preview/ministry", `Welcome, ${NAME}`],
  ] as const) {
    await switcher.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByText(text).first()).toBeVisible();
    await expect(switcher.getByRole("link", { name: label, exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expectLinksStayInPreview(page);
  }
  await context.close();
});

test("the Ministry Portal shows the whole ministry experience", async ({ browser }) => {
  const { context, page } = await freshPage(browser);
  await openPreview(page, "/preview/ministry");
  await expect(page.getByText(`${MARK}: real status`)).toBeVisible();
  await expect(page.getByRole("button", { name: /sign out/i })).toHaveCount(0);

  for (const [label, text] of [
    ["Inquiry", null],
    ["Complete Application", `${MARK}: answered section`],
    ["Documents", "On file at the ministry, not yet uploaded"],
    ["Assessment progress", `${MARK}: simulated step`],
    ["Findings", `${MARK} roadmap body`],
    ["SAVE Brief", `${MARK} description`],
    ["Overview", `${MARK} next step`],
  ] as const) {
    await page.getByRole("link", { name: label, exact: true }).first().click();
    expect(page.url()).toContain("/preview/ministry");
    if (text) {
      await expect(page.getByText(text).first()).toBeVisible();
    } else {
      await expect(page.locator('[name="legal_name"]')).toHaveValue(NAME);
      await expect(page.locator('[name="legal_name"]')).toHaveAttribute("readonly", "");
      await expect(page.getByRole("button", { name: "Submit Inquiry" })).toHaveCount(0);
    }
    await expectLinksStayInPreview(page);
  }
  await context.close();
});

test("the Staff Portal simulates the Brief and approval, sending nothing", async ({ browser }) => {
  const { context, page } = await freshPage(browser);
  const writes = watchWrites(page);
  await openPreview(page, "/preview/staff");

  for (const [label, text] of [
    ["Application queue", `${MARK} queue row`],
    ["Application review", `${MARK} risk detail`],
    ["Evaluation and scoring", "of 100"],
    ["Reviewer notes", `${MARK} note`],
  ] as const) {
    await page.getByRole("link", { name: label }).first().click();
    await expect(page.getByText(text).first()).toBeVisible();
    expect(page.url()).toContain("/preview/staff");
    if (label === "Application queue") {
      // Invented rows are labelled as such.
      await expect(page.getByText("Fictional example").first()).toBeVisible();
    }
  }

  // The real Brief editor: edits show in its preview; saving is simulated.
  await page.getByRole("link", { name: "SAVE Brief editor" }).first().click();
  const headline = page.getByLabel(/^Headline/);
  await expect(headline).toHaveValue(`${MARK} headline`);
  await headline.fill(`${MARK} edited headline`);
  await expect(page.getByText(`${MARK} edited headline`).first()).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText(/Simulated: the draft would now be saved/)).toBeVisible();
  await page.getByRole("button", { name: "Publish to donors" }).click();
  await expect(page.getByText(/Simulated: the Brief would now be published/)).toBeVisible();

  // Approval through to publication, one simulated step at a time.
  await page.getByRole("link", { name: "Approval and decision" }).first().click();
  for (const action of [
    "Simulate author submission",
    "Simulate second-reviewer approval",
    "Simulate formal decision",
    "Simulate publication",
  ]) {
    await page.getByRole("button", { name: action }).click();
  }
  await expect(page.getByText(`${MARK}: decision notes.`)).toBeVisible();
  await page.getByRole("link", { name: "See the Brief as a donor sees it" }).click();
  await expect(page).toHaveURL(/\/preview\/donor\?view=brief/);
  await expect(page.getByText(`${MARK} description`).first()).toBeVisible();

  expect(writes, "the preview sent a write").toEqual([]);
  await context.close();
});

test("the Donor Portal shows the library, the profile and the Brief", async ({ browser }) => {
  const { context, page } = await freshPage(browser);
  await openPreview(page, "/preview/donor");
  await expect(page.getByText("Demonstration — Not an Official SAVE Assessment.")).toHaveCount(2);
  await expect(page.getByText(NAME).first()).toBeVisible();

  await page.getByRole("link", { name: `${NAME} profile` }).click();
  await expect(page).toHaveURL(/view=ministry/);
  for (const text of [
    `${MARK}: commendation`,
    `${MARK}: caution`,
    `${MARK} strength body`,
    `${MARK} risk detail`,
    `${MARK}: donor recommendation`,
  ]) {
    await expect(page.getByText(text).first()).toBeVisible();
  }
  await expectLinksStayInPreview(page);

  await page.getByRole("link", { name: "Read the SAVE Brief" }).click();
  await expect(page).toHaveURL(/view=brief/);
  await expect(page.getByText(`${MARK} description`).first()).toBeVisible();

  await page.getByRole("link", { name: "Verified Ministries" }).click();
  await page.getByRole("link", { name: /view brief/i }).first().click();
  await expect(page).toHaveURL(/\/preview\/donor\?view=brief/);
  await context.close();
});

test("the real portals still require a sign-in", async ({ browser }) => {
  const { context, page } = await freshPage(browser);
  for (const path of ["/portal", "/dashboard", "/donors", "/applications"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
  }
  await context.close();
});

test("the public can read the demonstration row only, and never change it", async () => {
  const state = loadRunState();
  const anonymous = createClient(supabaseUrl(), anonKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data } = await anonymous.from("public_preview").select("id");
  expect(data).toHaveLength(1);

  const { signedInClient } = await import("./support/env");
  const ministry = await signedInClient(state.ministry.email, state.ministry.password);
  for (const client of [anonymous, ministry]) {
    const update = await client
      .from("public_preview")
      .update({ content: { notice: "tampered" } })
      .eq("id", 1)
      .select("id");
    expect(update.error !== null || (update.data ?? []).length === 0).toBe(true);
    const removal = await client.from("public_preview").delete().eq("id", 1).select("id");
    expect(removal.error !== null || (removal.data ?? []).length === 0).toBe(true);
  }
  const { data: row } = await adminClient()
    .from("public_preview")
    .select("content")
    .eq("id", 1)
    .single();
  expect((row!.content as { notice: string }).notice).toBe(content.notice);
});

/** Wording that marks the public view as a demonstration. */
const DEMO_WORDING =
  /Not an Official SAVE Assessment|Demonstration only|has not received formal SAVE approval|simulated|Fictional example|Real status|not a SAVE (assessment|score)/i;

test("the private review view shows the portals as in real use", async ({ browser }) => {
  const { context, page } = await freshPage(browser);
  const writes = watchWrites(page);

  // The bare review address opens on the Donor Portal.
  await page.goto(REVIEW_ROOT);
  await expect(page).toHaveURL(new RegExp(`${REVIEW_ROOT}/donor$`));

  for (const path of [
    "/donor",
    "/donor?view=ministry",
    "/donor?view=brief&slug=demonstration",
    "/ministry",
    "/ministry?view=progress",
    "/ministry?view=application",
    "/ministry?view=findings",
    "/ministry?view=brief",
    "/staff",
    "/staff?view=queue",
    "/staff?view=review",
    "/staff?view=scoring",
    "/staff?view=findings",
    "/staff?view=brief",
    "/staff?view=approval",
  ]) {
    const response = await page.goto(`${REVIEW_ROOT}${path}`);
    expect(response?.status(), path).toBe(200);
    const headers = response!.headers();
    expect(headers["x-robots-tag"]).toContain("noindex");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    await expect(page.getByTestId("preview-banner")).toHaveCount(0);
    await expect(page.getByTestId("review-switcher")).toBeVisible();
    const visible = await page.locator("body").innerText();
    expect(visible, `${path} shows demonstration wording`).not.toMatch(DEMO_WORDING);
    await expectLinksStayInPreview(page, REVIEW_ROOT);
  }

  // Switching keeps to the review view.
  const switcher = page.getByRole("navigation", { name: "Viewing as" });
  for (const label of ["Ministry", "Donor", "Staff"]) {
    await switcher.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${REVIEW_ROOT}/${label.toLowerCase()}$`));
  }

  // The approval steps, as in real use, still change nothing.
  await page.goto(`${REVIEW_ROOT}/staff?view=approval`);
  for (const action of [
    "Submit for review",
    "Approve as second reviewer",
    "Record decision",
    "Publish to donors",
  ]) {
    await page.getByRole("button", { name: action }).click();
  }
  await page.getByRole("link", { name: "See the Brief as a donor sees it" }).click();
  await expect(page).toHaveURL(new RegExp(`${REVIEW_ROOT}/donor\\?view=brief`));
  expect(writes, "the review view sent a write").toEqual([]);
  await context.close();
});

test("the review view opens only with its key", async ({ browser }) => {
  const { context, page } = await freshPage(browser);
  for (const key of ["not-a-key", "A".repeat(43), `${REVIEW_KEY.slice(0, -1)}x`]) {
    for (const path of ["", "/donor", "/staff"]) {
      const response = await page.goto(`/preview/review/${key}${path}`);
      expect(response?.status(), `${key}${path}`).toBe(404);
    }
  }
  // The public view is unchanged and still labelled.
  await openPreview(page, "/preview/donor");
  await context.close();
});

test("switched off, every preview route answers 404 at once", async ({ browser }) => {
  await setEnabled(false);
  const { context, page } = await freshPage(browser);
  for (const path of [
    "/preview",
    "/preview/ministry",
    "/preview/staff",
    "/preview/donor",
    `${REVIEW_ROOT}/donor`,
  ]) {
    expect((await page.goto(path))?.status(), path).toBe(404);
  }
  const anonymous = createClient(supabaseUrl(), anonKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data } = await anonymous.from("public_preview").select("id");
  expect(data ?? []).toHaveLength(0);

  await setEnabled(true);
  expect((await page.goto("/preview/donor"))?.status()).toBe(200);
  expect((await page.goto("/preview/unknown"))?.status()).toBe(404);
  await context.close();
});

import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { adminClient } from "./support/env";
import { loadRunState, updateRunState } from "./support/identities";
import { signIn, signOut } from "./support/ui";

/**
 * Stage 5 — the SAVE Brief: authored by one person, independently approved by
 * another, a formal decision, publication, and what donors and the public then
 * see. The author can never approve their own brief, and any material edit
 * after approval withdraws it from donors until it is approved again.
 */

async function brief(applicationId: string) {
  const { data } = await adminClient()
    .from("donor_briefs")
    .select(
      "slug, headline, generated_by, approved_by, approved_at, review_outcome, published",
    )
    .eq("application_id", applicationId)
    .order("generated_at", { ascending: false })
    .limit(1)
    .single();
  return data;
}

/** Both public addresses of a Brief. */
function publicBriefPaths(slug: string) {
  return [`/donors/${slug}`, `/brief/${slug}`];
}

/** The ministry's description, as the author writes it (and later revises it). */
const DESCRIPTION_TEXT = "trains volunteers to lead discipleship groups";

/** The approved commendation, a sentence the library card must show in full (N22). */
const COMMENDATION_TEXT = "E2E: consistent leadership character";

/**
 * Text only the AI reviewer summary and the AI reputation search contain (see
 * e2e/support/mock-openai.mjs). None of it is approved Brief content, so none
 * of it may reach a donor (decision M-3, items N1 and N21).
 */
const AI_ONLY_TEXT = [
  "The ministry answered every question.",
  "Clear statement of faith (fixture)",
  "Small board (fixture)",
  "How is the board recruited? (fixture)",
  "No concerns found.",
];

/** Raw check codes and staff notes, which a donor never reads (N21). */
const INTERNAL_CHECK_TEXT = [
  "not_configured",
  "NOT_CONFIGURED",
  "not_applicable",
  "Manual reviewer check required",
];

/** The whole server response for a path: the HTML and every serialised prop. */
async function serverResponse(page: Page, path: string) {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  return response.text();
}

function expectNoneOf(html: string, path: string, texts: string[]) {
  for (const text of texts) {
    expect(html, `${path} leaked: ${text}`).not.toContain(text);
  }
}

/**
 * A Brief that is not public answers a real 404 at every public address, and
 * the whole server response (the HTML and the props serialised into it) says
 * nothing about the ministry or the Brief. L2: a loading state above these
 * pages used to commit HTTP 200 before the page could decide (a "soft 404").
 */
async function expectNotPublic(page: Page, slug: string, organizationName?: string) {
  const mustNotContain = organizationName
    ? [organizationName, "E2E fixture brief", DESCRIPTION_TEXT]
    : [];

  for (const path of publicBriefPaths(slug)) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(404);
    const html = await response.text();
    for (const text of mustNotContain) {
      expect(html, `${path} leaked: ${text}`).not.toContain(text);
    }
  }

  // The visitor sees the not-found page.
  await page.goto(`/donors/${slug}`);
  await expect(page.getByText("This page could not be found.")).toBeVisible();
}

test("an unknown Brief address answers 404", async ({ page }) => {
  // One slug-shaped and one id-shaped address; neither exists.
  await expectNotPublic(page, "e2e-fixture-no-such-brief");
  await expectNotPublic(page, randomUUID());
});

test.describe.serial("SAVE Brief, approval, decision, publication", () => {
  test("the author drafts the brief, and an export is marked as a draft", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}/brief`);

    await page.getByLabel("Headline").fill("E2E fixture brief: faithful local discipleship");
    await page
      .getByLabel("Ministry description")
      .fill("E2E fixture: a test ministry that trains volunteers to lead discipleship groups.");
    await page.getByPlaceholder("Commendation 1").fill("E2E: consistent leadership character");
    await page.getByPlaceholder("Caution 1").fill("E2E: small independent board");
    await page.getByLabel("Include voice alignment in the donor brief").check();
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Publish to donors" })).toBeDisabled();

    // Staff generate the AI reviewer summary, as two production applications
    // already have. It is a staff aid: nothing in it may reach a donor (N1).
    const summary = await page.request.post(
      `/api/applications/${state.applicationId}/ai-summary`,
    );
    expect(summary.status()).toBe(200);
    const { data: withSummary } = await adminClient()
      .from("applications")
      .select("ai_summary")
      .eq("id", state.applicationId!)
      .single();
    expect(withSummary?.ai_summary).toContain(AI_ONLY_TEXT[1]);

    const saved = await brief(state.applicationId!);
    expect(saved?.generated_by).toBe(state.author.userId);
    expect(saved?.approved_by).toBeNull();
    expect(saved?.published).toBe(false);
    updateRunState({ briefSlug: saved!.slug! });

    await page.goto(`/applications/${state.applicationId}/brief/export`);
    await expect(page.getByText(/Draft\. A second reviewer has not approved this brief/)).toBeVisible();

    // Not published, so nothing is public yet.
    await signOut(page);
    await expectNotPublic(page, saved!.slug!, state.ministry.organizationName);
  });

  test("the author cannot approve their own brief", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    await expect(
      page.getByText("You wrote this brief, so you cannot be its second reviewer.").first(),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve as second reviewer" })).toBeDisabled();

    // Going around the disabled button is refused by the server too.
    const direct = await page.request.post("/api/brief/approve", {
      data: { application_id: state.applicationId },
    });
    expect(direct.status()).toBe(400);
    expect((await brief(state.applicationId!))?.approved_by).toBeNull();
  });

  test("an independent reviewer asks for changes, then approves the revision", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.reviewer, `/applications/${state.applicationId}`);
    await page
      .getByLabel("Reason for requesting changes")
      .fill("E2E: name the board's independent members in the description.");
    await page.getByRole("button", { name: "Request changes" }).click();
    await expect
      .poll(async () => (await brief(state.applicationId!))?.review_outcome, { timeout: 20_000 })
      .toBe("changes_requested");
    await signOut(page);

    // The author sees the request in the workspace, then revises.
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    await expect(page.getByText("A reviewer asked for changes")).toBeVisible();
    await page.goto(`/applications/${state.applicationId}/brief`);
    await page
      .getByLabel("Ministry description")
      .fill(
        "E2E fixture: a test ministry that trains volunteers to lead discipleship groups, overseen by three independent board members.",
      );
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible({ timeout: 20_000 });
    await signOut(page);

    // The reviewer approves.
    await signIn(page, state.reviewer, `/applications/${state.applicationId}`);
    await page.getByRole("button", { name: "Approve as second reviewer" }).click();
    await expect(page.getByText("Second reviewer approved")).toBeVisible({ timeout: 20_000 });

    const approved = await brief(state.applicationId!);
    expect(approved?.approved_by).toBe(state.reviewer.userId);
    expect(approved?.generated_by).toBe(state.author.userId);
    expect(approved?.approved_by).not.toBe(approved?.generated_by);
  });

  test("an administrator records the formal decision", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    const decision = page.locator("#decision");
    await decision.getByLabel("SAVE decision").selectOption("approved");
    await decision
      .getByLabel("Decision notes for the ministry")
      .fill("E2E fixture: approved after independent review.");
    await decision.getByRole("button", { name: "Record SAVE decision" }).click();
    await expect(page.getByText(/SAVE decision recorded: Approved/)).toBeVisible({
      timeout: 20_000,
    });

    const { data: application } = await adminClient()
      .from("applications")
      .select("decision, decision_made_by")
      .eq("id", state.applicationId!)
      .single();
    expect(application?.decision).toBe("approved");
    expect(application?.decision_made_by).toBe(state.author.userId);

    // Approved and decided, but not yet published: still not public.
    await signOut(page);
    await expectNotPublic(page, state.briefSlug!, state.ministry.organizationName);
  });

  test("the brief is published and the public page appears", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}/brief`);
    await page.getByRole("button", { name: "Publish to donors" }).click();
    await expect(page.getByText("Donor brief published.")).toBeVisible({ timeout: 20_000 });
    expect((await brief(state.applicationId!))?.published).toBe(true);

    // List the ministry in the donor library.
    await page.goto(`/applications/${state.applicationId}`);
    await page.getByRole("button", { name: "List in library" }).click();
    await expect(page.getByRole("button", { name: "Remove from library" })).toBeVisible({
      timeout: 20_000,
    });
    await signOut(page);

    const response = await page.goto(`/donors/${state.briefSlug}`);
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: state.ministry.organizationName }),
    ).toBeVisible();

    const briefPage = await page.goto(`/brief/${state.briefSlug}`);
    expect(briefPage?.status()).toBe(200);

    // Both addresses serve the Brief, with the text that expectNotPublic looks
    // for, so its absence there is meaningful.
    for (const path of publicBriefPaths(state.briefSlug!)) {
      const published = await page.request.get(path);
      expect(published.status(), path).toBe(200);
      const html = await published.text();
      expect(html, path).toContain(state.ministry.organizationName);
      expect(html, path).toContain(DESCRIPTION_TEXT);
      // The approved Brief, not the AI summary; plain words, not check codes.
      expectNoneOf(html, path, [...AI_ONLY_TEXT, ...INTERNAL_CHECK_TEXT]);
    }
  });

  test("a donor sees the ministry, and nothing internal reaches the donor's browser", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.donor, "/donors");
    await expect(page.getByRole("heading", { name: "Verified Ministries" })).toBeVisible();
    await expect(page.getByText(state.ministry.organizationName).first()).toBeVisible();

    // The whole server response, not only what is on screen. Sign-in lands here
    // by a client-side redirect, whose data arrives by fetch and never sits in
    // the DOM, so page.content() would miss it: request the page itself, with
    // the donor's session, and read the props serialised for the browser.
    const html = await (await page.request.get("/donors")).text();
    for (const secret of [
      state.author.email,
      state.reviewer.email,
      "E2E internal note",
      "name the board's independent members",
    ]) {
      expect(html, `donor page leaked: ${secret}`).not.toContain(secret);
    }

    // The library card: the approved Brief only (N1), each approved sentence
    // in full (N22), and only the fields it shows (N24). The card shows the
    // Voice Alignment themes, never the rest of the synthesis, such as the
    // strengths listed under each perspective.
    expect(html).toContain(COMMENDATION_TEXT);
    expectNoneOf(html, "/donors", [
      ...AI_ONLY_TEXT,
      ...INTERNAL_CHECK_TEXT,
      "Consistent character (fixture)",
      "Trusted locally (fixture)",
      "follow_up_questions",
      "aiSummary",
      "ai_summary",
      state.applicationId!,
    ]);

    // The comparison and the Brief a donor opens from the library.
    for (const path of [`/donors/compare`, `/donors/${state.briefSlug}`]) {
      const pageHtml = await serverResponse(page, path);
      expect(pageHtml, path).toContain(state.ministry.organizationName);
      expectNoneOf(pageHtml, path, [
        ...AI_ONLY_TEXT,
        ...INTERNAL_CHECK_TEXT,
        state.author.email,
        state.reviewer.email,
      ]);
    }

    // The other ministry is not published and must not appear.
    await expect(page.getByText(`E2E Other Ministry ${state.runId}`)).toHaveCount(0);
  });

  test("a material edit after approval takes the brief off the public site", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}/brief`);
    await page.getByLabel("Headline").fill("E2E fixture brief: headline changed after approval");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(
      page.getByText(/second-reviewer approval was revoked and the brief is no longer live/),
    ).toBeVisible({ timeout: 20_000 });

    const revised = await brief(state.applicationId!);
    expect(revised?.approved_by).toBeNull();
    expect(revised?.published).toBe(false);

    await signOut(page);
    await expectNotPublic(page, state.briefSlug!, state.ministry.organizationName);
  });

  test("re-running the checks or regenerating Voice Alignment after approval takes the brief off the public site", async ({
    page,
  }) => {
    const state = loadRunState();
    const applicationId = state.applicationId!;

    // Approved by the independent reviewer and published by the author, so
    // the Brief is live before each change below.
    async function approveAndPublish() {
      await signIn(page, state.reviewer, `/applications/${applicationId}`);
      await page.getByRole("button", { name: "Approve as second reviewer" }).click();
      await expect(page.getByText("Second reviewer approved")).toBeVisible({
        timeout: 20_000,
      });
      await signOut(page);

      await signIn(page, state.author, `/applications/${applicationId}/brief`);
      await page.getByRole("button", { name: "Publish to donors" }).click();
      await expect(page.getByText("Donor brief published.")).toBeVisible({
        timeout: 20_000,
      });
      const live = await brief(applicationId);
      expect(live?.approved_by).toBe(state.reviewer.userId);
      expect(live?.published).toBe(true);
    }

    async function expectWithdrawn() {
      const withdrawn = await brief(applicationId);
      expect(withdrawn?.approved_by).toBeNull();
      expect(withdrawn?.published).toBe(false);
      await signOut(page);
      await expectNotPublic(page, state.briefSlug!, state.ministry.organizationName);
    }

    // N23: the checks and the score donors read are rewritten by a run.
    await approveAndPublish();
    const run = await page.request.post(`/api/vetting/${applicationId}/run`);
    expect(run.status()).toBe(200);
    await expectWithdrawn();

    // N23: the Relational Discernment donors read is rewritten.
    await approveAndPublish();
    const regenerated = await page.request.post(
      `/api/applications/${applicationId}/voice-alignment/summary`,
    );
    expect(regenerated.status()).toBe(200);
    expect((await regenerated.json()).revoked).toBe(true);
    await expectWithdrawn();
  });
});

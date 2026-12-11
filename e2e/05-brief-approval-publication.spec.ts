import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { createClient } from "@supabase/supabase-js";

import {
  adminClient,
  anonKey,
  signedInClient,
  supabaseUrl,
} from "./support/env";
import { loadRunState, updateRunState } from "./support/identities";
import { resetMockOpenAI, setMockAlignmentStatus } from "./support/fixtures";
import {
  declareConflict,
  declareNoConflict,
  signIn,
  signOut,
} from "./support/ui";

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
      "id, slug, headline, generated_by, approved_by, approved_at, approved_version_id, review_outcome, published",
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

/** The approved commendation and caution: in the Brief, never on a library card (F-6). */
const COMMENDATION_TEXT = "E2E: consistent leadership character";
const CAUTION_TEXT = "E2E: small independent board";

/** The author's own Voice Alignment statement, the only Voice Alignment donors read (F-4). */
const VA_STATEMENT =
  "E2E fixture: staff and people outside the ministry describe the same faithful ministry.";

const BANNER =
  "You are approving exactly what donors will see. Anything in the grey area is for staff only.";

/** The approved snapshot a published Brief is rendered from (F-7). */
async function approvedSnapshot(applicationId: string) {
  const current = await brief(applicationId);
  expect(current?.approved_version_id).toBeTruthy();
  const { data } = await adminClient()
    .from("brief_versions")
    .select("content, content_hash, version")
    .eq("id", current!.approved_version_id!)
    .single();
  return data!;
}

async function events(briefId: string) {
  const { data } = await adminClient()
    .from("brief_approval_events")
    .select("event, version_id, reason")
    .eq("brief_id", briefId)
    .order("created_at", { ascending: true });
  return data ?? [];
}

/** The second reviewer approves on the Brief review screen. */
async function approveAsSecondReviewer(page: Page, applicationId: string) {
  await page.goto(`/applications/${applicationId}/brief/review`);
  await expect(page.getByText(BANNER)).toBeVisible();
  await declareNoConflict(page, "second_reviewer");
  const concerns = page.locator("[data-concerns-addressed]");
  if (await concerns.count()) {
    // Unchecked by default; the caution covers it.
    await expect(concerns).not.toBeChecked();
    await concerns.check();
  }
  await page.getByRole("button", { name: "Approve this Brief" }).click();
  await expect(
    page.getByText("A second reviewer approved this exact Brief."),
  ).toBeVisible({
    timeout: 20_000,
  });
}

/** The assessment lead publishes from the Brief editor. */
async function publish(page: Page, applicationId: string) {
  await page.goto(`/applications/${applicationId}/brief`);
  const button = page.getByRole("button", { name: "Publish to donors" });
  await expect(button).toBeDisabled();
  await declareNoConflict(page, "assessment_lead");
  await button.click();
  await expect(page.getByText("Donor brief published.")).toBeVisible({
    timeout: 20_000,
  });
}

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
async function expectNotPublic(
  page: Page,
  slug: string,
  organizationName?: string,
) {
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
    await signIn(
      page,
      state.author,
      `/applications/${state.applicationId}/brief`,
    );

    await page
      .getByLabel("Headline")
      .fill("E2E fixture brief: faithful local discipleship");
    await page
      .getByLabel("Ministry description")
      .fill(
        "E2E fixture: a test ministry that trains volunteers to lead discipleship groups.",
      );
    await page.getByPlaceholder("Commendation 1").fill(COMMENDATION_TEXT);
    await page.getByPlaceholder("Caution 1").fill(CAUTION_TEXT);
    await page.getByLabel("Include Voice Alignment in the Brief").check();

    // The AI synthesis is only a starting point the author edits.
    const statement = page.getByLabel(
      "Voice Alignment statement for donors (written by the author)",
    );
    await expect(statement).toHaveValue("");
    await page
      .getByRole("button", { name: "Start from the AI synthesis" })
      .click();
    await expect(statement).not.toHaveValue("");
    await statement.fill(VA_STATEMENT);

    // The author declares any conflict before the first save.
    const save = page.getByRole("button", { name: "Save draft" });
    await expect(save).toBeDisabled();
    await declareNoConflict(page, "brief_author");
    await save.click();
    await expect(page.getByText("Draft saved.")).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByRole("button", { name: "Publish to donors" }),
    ).toBeDisabled();

    // Staff generate the AI reviewer summary. It is a staff aid: nothing in
    // it may reach a donor (N1).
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

    // The first save is version 1, and the author's declaration is on record.
    const admin = adminClient();
    const { data: versions } = await admin
      .from("brief_versions")
      .select("version")
      .eq("brief_id", saved!.id);
    expect(versions?.map((row) => row.version)).toEqual([1]);
    const { data: declarations } = await admin
      .from("assessment_declarations")
      .select("role, stage, has_disqualifying_conflict, relationships")
      .eq("application_id", state.applicationId!)
      .eq("declarant_id", state.author.userId);
    expect(declarations).toContainEqual({
      has_disqualifying_conflict: false,
      relationships: "None",
      role: "brief_author",
      stage: "brief_authoring",
    });

    await page.goto(`/applications/${state.applicationId}/brief/export`);
    await expect(
      page.getByText(
        /Draft\. A second reviewer has not approved this exact version/,
      ),
    ).toBeVisible();
    await expect(page.getByText("DRAFT — not approved").first()).toBeVisible();

    // Not published, so nothing is public yet.
    await signOut(page);
    await expectNotPublic(page, saved!.slug!, state.ministry.organizationName);
  });

  test("the author cannot approve their own brief", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    await expect(
      page
        .getByText(
          "You wrote this brief, so you cannot be its second reviewer.",
        )
        .first(),
    ).toBeVisible();

    await page.goto(`/applications/${state.applicationId}/brief/review`);
    await expect(page.getByText("You wrote this Brief")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Approve this Brief" }),
    ).toHaveCount(0);

    // Going around the screen is refused by the server too.
    const direct = await page.request.post("/api/brief/approve", {
      data: {
        application_id: state.applicationId,
        content_hash: "0".repeat(64),
        declaration: {
          has_disqualifying_conflict: false,
          relationships: "None",
        },
      },
    });
    expect(direct.status()).toBe(400);
    expect((await brief(state.applicationId!))?.approved_by).toBeNull();
  });

  test("an independent reviewer sends the Brief back, then approves the revision", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(
      page,
      state.reviewer,
      `/applications/${state.applicationId}/brief/review`,
    );

    // The reviewer sees exactly the donor Brief, inside the staff frame.
    await expect(page.getByText(BANNER)).toBeVisible();
    const frame = page.locator("[data-staff-frame]");
    await expect(frame.locator("[data-save-brief]")).toContainText(
      COMMENDATION_TEXT,
    );
    await expect(frame.locator("[data-save-brief]")).toContainText(
      VA_STATEMENT,
    );
    await expect(frame.locator("[data-check-result]")).toHaveCount(4);
    // No answer is pre-selected in the declaration.
    await expect(
      page.locator(
        '[data-declaration="second_reviewer"] input[type="radio"]:checked',
      ),
    ).toHaveCount(0);

    await declareNoConflict(page, "second_reviewer");
    await page
      .getByLabel("Notes for the author")
      .fill("E2E: name the board's independent members in the description.");
    await page.getByRole("button", { name: "Send back with notes" }).click();
    await expect
      .poll(async () => (await brief(state.applicationId!))?.review_outcome, {
        timeout: 20_000,
      })
      .toBe("changes_requested");
    await signOut(page);

    // The author sees the request in the workspace, then revises.
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    await expect(page.getByText("A reviewer asked for changes")).toBeVisible();
    await page.goto(`/applications/${state.applicationId}/brief`);
    // Declared once for this application: not asked again.
    await expect(page.locator('[data-declaration="brief_author"]')).toHaveCount(
      0,
    );
    await page
      .getByLabel("Ministry description")
      .fill(
        "E2E fixture: a test ministry that trains volunteers to lead discipleship groups, overseen by three independent board members.",
      );
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible({
      timeout: 20_000,
    });
    await signOut(page);

    // A stale review approves nothing.
    await signIn(
      page,
      state.reviewer,
      `/applications/${state.applicationId}/brief/review`,
    );
    const stale = await page.request.post("/api/brief/approve", {
      data: {
        application_id: state.applicationId,
        approve: true,
        content_hash: "0".repeat(64),
        declaration: {
          has_disqualifying_conflict: false,
          relationships: "None",
        },
      },
    });
    expect(stale.status()).toBe(409);
    expect((await stale.json()).error).toBe(
      "The Brief changed while you were reviewing it. Reload and review it again.",
    );
    expect((await brief(state.applicationId!))?.approved_by).toBeNull();

    await approveAsSecondReviewer(page, state.applicationId!);

    const approved = await brief(state.applicationId!);
    expect(approved?.approved_by).toBe(state.reviewer.userId);
    expect(approved?.generated_by).toBe(state.author.userId);
    expect(approved?.approved_by).not.toBe(approved?.generated_by);
    expect(approved?.approved_version_id).toBeTruthy();

    const history = await events(approved!.id);
    expect(history.map((entry) => entry.event)).toEqual([
      "changes_requested",
      "approved",
    ]);
    expect(history[1].version_id).toBe(approved!.approved_version_id);
  });

  test("an administrator records the formal decision", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    const decision = page.locator("#decision");
    await decision.getByLabel("SAVE decision").selectOption("approved");
    await decision
      .getByLabel("Decision notes for the ministry")
      .fill("E2E fixture: approved after independent review.");
    const record = decision.getByRole("button", {
      name: "Record SAVE decision",
    });
    await expect(record).toBeDisabled();
    await declareNoConflict(decision, "assessment_lead");
    await record.click();
    await expect(
      page.getByText(/SAVE decision recorded: Approved/),
    ).toBeVisible({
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
    await expectNotPublic(
      page,
      state.briefSlug!,
      state.ministry.organizationName,
    );
  });

  test("the brief is published and donors read the approved snapshot", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(
      page,
      state.author,
      `/applications/${state.applicationId}/brief`,
    );
    await publish(page, state.applicationId!);
    expect((await brief(state.applicationId!))?.published).toBe(true);

    // List the ministry in the donor library.
    await page.goto(`/applications/${state.applicationId}`);
    await page.getByRole("button", { name: "List in library" }).click();
    await expect(
      page.getByRole("button", { name: "Remove from library" }),
    ).toBeVisible({
      timeout: 20_000,
    });
    await signOut(page);

    const response = await page.goto(`/donors/${state.briefSlug}`);
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: state.ministry.organizationName,
      }),
    ).toBeVisible();

    const snapshot = await approvedSnapshot(state.applicationId!);
    const content = snapshot.content as {
      cautions: string[];
      commendations: string[];
      externalChecks: { rows: Array<{ label: string; sentence: string }> };
      summary: string;
      voiceAlignment: string | null;
    };
    expect(content.voiceAlignment).toBe(VA_STATEMENT);

    // Both addresses serve exactly the approved snapshot.
    for (const path of publicBriefPaths(state.briefSlug!)) {
      const published = await page.request.get(path);
      expect(published.status(), path).toBe(200);
      const html = await published.text();
      expect(html, path).toContain(state.ministry.organizationName);
      for (const text of [
        content.summary,
        ...content.commendations,
        ...content.cautions,
        content.voiceAlignment!,
        ...content.externalChecks.rows.map((row) => row.sentence),
      ]) {
        expect(html, `${path} is missing approved text: ${text}`).toContain(
          text.replace(/'/g, "&#x27;"),
        );
      }
      // The approved Brief, not the AI summary or the synthesis; plain words,
      // not check codes; and never "flagged".
      expect(html, path).not.toMatch(/flagged/i);
      expectNoneOf(html, path, [
        ...AI_ONLY_TEXT,
        ...INTERNAL_CHECK_TEXT,
        "Consistent character (fixture)",
        "Trusted locally (fixture)",
      ]);
    }
  });

  test("a donor sees the library card, and nothing internal reaches the donor's browser", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.donor, "/donors");
    await expect(
      page.getByRole("heading", { name: "Verified Ministries" }),
    ).toBeVisible();
    await expect(
      page.getByText(state.ministry.organizationName).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Read the Brief →" }).first(),
    ).toBeVisible();

    // The whole server response, not only what is on screen: the props
    // serialised for the browser are read too.
    const html = await (await page.request.get("/donors")).text();
    for (const secret of [
      state.author.email,
      state.reviewer.email,
      "E2E internal note",
      "name the board's independent members",
    ]) {
      expect(html, `donor page leaked: ${secret}`).not.toContain(secret);
    }

    // F-6: the card is a pointer to the Brief. Its first summary sentence is
    // there; the findings, flags, scores and Voice Alignment are not.
    expect(html).toContain(
      "E2E fixture: a test ministry that trains volunteers",
    );
    expectNoneOf(html, "/donors", [
      ...AI_ONLY_TEXT,
      ...INTERNAL_CHECK_TEXT,
      COMMENDATION_TEXT,
      CAUTION_TEXT,
      VA_STATEMENT,
      "Consistent character (fixture)",
      "Trusted locally (fixture)",
      "riskFlagCount",
      "highestRiskSeverity",
      "voiceAlignment",
      '"score"',
      "follow_up_questions",
      "aiSummary",
      "ai_summary",
      state.applicationId!,
    ]);
    expect(html).not.toMatch(/flagged/i);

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
    await expect(
      page.getByText(`E2E Other Ministry ${state.runId}`),
    ).toHaveCount(0);
  });

  test("regenerating the AI summaries leaves the approved Brief published (F-7)", async ({
    page,
  }) => {
    const state = loadRunState();
    const applicationId = state.applicationId!;
    await signIn(page, state.author, `/applications/${applicationId}`);
    const before = await approvedSnapshot(applicationId);

    const summary = await page.request.post(
      `/api/applications/${applicationId}/ai-summary`,
    );
    expect(summary.status()).toBe(200);

    // The same Voice Alignment status: the Brief donors read is unchanged.
    const regenerated = await page.request.post(
      `/api/applications/${applicationId}/voice-alignment/summary`,
    );
    expect(regenerated.status()).toBe(200);
    expect((await regenerated.json()).revoked).toBe(false);

    const after = await brief(applicationId);
    expect(after?.approved_by).toBe(state.reviewer.userId);
    expect(after?.published).toBe(true);
    expect((await approvedSnapshot(applicationId)).content_hash).toBe(
      before.content_hash,
    );

    await signOut(page);
    const html = await serverResponse(page, `/donors/${state.briefSlug}`);
    expect(html).toContain(VA_STATEMENT);
  });

  test("a material edit withdraws approval, and the history keeps both versions", async ({
    page,
  }) => {
    const state = loadRunState();
    const applicationId = state.applicationId!;
    const approvedBefore = await approvedSnapshot(applicationId);

    await signIn(page, state.author, `/applications/${applicationId}/brief`);
    await page
      .getByLabel("Headline")
      .fill("E2E fixture brief: headline changed after approval");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(
      page.getByText(
        /^Approval withdrawn on .+: .+\. The Brief is no longer published\. The approved version is kept in the history\.$/,
      ),
    ).toBeVisible({ timeout: 20_000 });

    const revised = await brief(applicationId);
    expect(revised?.approved_by).toBeNull();
    expect(revised?.approved_version_id).toBeNull();
    expect(revised?.published).toBe(false);

    // The history: the approved version and the edited one, and the
    // withdrawal recorded against the approved version.
    const history = await events(revised!.id);
    expect(history.map((entry) => entry.event)).toEqual([
      "changes_requested",
      "approved",
      "withdrawn",
    ]);
    const { data: versions } = await adminClient()
      .from("brief_versions")
      .select("id, version, content")
      .eq("brief_id", revised!.id)
      .order("version");
    expect(versions!.length).toBeGreaterThanOrEqual(3);
    const latest = versions![versions!.length - 1];
    expect((latest.content as { headline: string }).headline).toBe(
      "E2E fixture brief: headline changed after approval",
    );
    expect(history[2].version_id).toBe(
      versions!.find((row) => row.version === approvedBefore.version)!.id,
    );

    await page.goto(`/applications/${applicationId}/brief/review`);
    const table = page.locator("[data-brief-history]");
    await expect(table.locator('[data-history-event="withdrawn"]')).toHaveCount(
      1,
    );
    await expect(table.locator('[data-history-event="approved"]')).toHaveCount(
      1,
    );
    await expect(
      page.locator(`[data-brief-version="${approvedBefore.version}"]`),
    ).toHaveCount(1);
    await expect(
      page.locator(`[data-brief-version="${latest.version}"]`),
    ).toHaveCount(1);

    await signOut(page);
    await expectNotPublic(
      page,
      state.briefSlug!,
      state.ministry.organizationName,
    );
  });

  test("re-running the checks after approval takes the brief off the public site", async ({
    page,
  }) => {
    const state = loadRunState();
    const applicationId = state.applicationId!;

    // Approved again by the independent reviewer and published by the lead.
    await signIn(page, state.reviewer, `/applications/${applicationId}`);
    await approveAsSecondReviewer(page, applicationId);
    await signOut(page);
    await signIn(page, state.author, `/applications/${applicationId}/brief`);
    await publish(page, applicationId);
    const live = await brief(applicationId);
    expect(live?.approved_by).toBe(state.reviewer.userId);
    expect(live?.published).toBe(true);

    // N23: the checks donors read are rewritten by a run.
    const run = await page.request.post(`/api/vetting/${applicationId}/run`);
    expect(run.status()).toBe(200);
    const withdrawn = await brief(applicationId);
    expect(withdrawn?.approved_by).toBeNull();
    expect(withdrawn?.published).toBe(false);
    await signOut(page);
    await expectNotPublic(
      page,
      state.briefSlug!,
      state.ministry.organizationName,
    );
  });

  test("a Voice Alignment status change takes the published Brief off the public site, in one step with its history (USA-380)", async ({
    page,
  }) => {
    const state = loadRunState();
    const applicationId = state.applicationId!;

    // Approved again and published, with the author's Voice Alignment statement.
    await signIn(page, state.reviewer, `/applications/${applicationId}`);
    await approveAsSecondReviewer(page, applicationId);
    await signOut(page);
    await signIn(page, state.author, `/applications/${applicationId}/brief`);
    await publish(page, applicationId);
    const live = await brief(applicationId);
    expect(live?.published).toBe(true);
    const approvedVersion = live!.approved_version_id;
    const html = await serverResponse(page, `/donors/${state.briefSlug}`);
    expect(html).toContain(VA_STATEMENT);
    const eventsBefore = (await events(live!.id)).length;

    // A new synthesis whose status differs: saved, versioned and withdrawn
    // together.
    await setMockAlignmentStatus("misaligned");
    try {
      const changed = await page.request.post(
        `/api/applications/${applicationId}/voice-alignment/summary`,
      );
      expect(changed.status()).toBe(200);
      expect((await changed.json()).revoked).toBe(true);
    } finally {
      await resetMockOpenAI();
    }

    const withdrawn = await brief(applicationId);
    expect(withdrawn?.approved_by).toBeNull();
    expect(withdrawn?.approved_version_id).toBeNull();
    expect(withdrawn?.published).toBe(false);
    const history = await events(live!.id);
    expect(history).toHaveLength(eventsBefore + 1);
    expect(history[history.length - 1]).toMatchObject({
      event: "withdrawn",
      reason: "the Voice Alignment status changed (aligned to misaligned)",
      version_id: approvedVersion,
    });
    const { data: synthesis } = await adminClient()
      .from("voice_alignment_summaries")
      .select("status")
      .eq("application_id", applicationId)
      .single();
    expect(synthesis?.status).toBe("misaligned");
    const { data: newest } = await adminClient()
      .from("brief_versions")
      .select("id, reason")
      .eq("brief_id", live!.id)
      .order("version", { ascending: false })
      .limit(1)
      .single();
    // When the new status changes what donors would read (the tier), the
    // Brief's latest version records it.
    if (newest?.id !== approvedVersion) {
      expect(newest?.reason).toBe(
        "the Voice Alignment status changed (aligned to misaligned)",
      );
    }

    // Donors no longer reach it, and nothing of it is in the response.
    await signOut(page);
    await expectNotPublic(
      page,
      state.briefSlug!,
      state.ministry.organizationName,
    );

    // Back to "aligned" so later specs start from the usual fixture.
    await signIn(page, state.author, `/applications/${applicationId}`);
    const restored = await page.request.post(
      `/api/applications/${applicationId}/voice-alignment/summary`,
    );
    expect(restored.status()).toBe(200);
    expect((await restored.json()).revoked).toBe(false);
    await signOut(page);
  });

  test("ministry, donor and anonymous sessions cannot read versions, approvals or declarations", async () => {
    const state = loadRunState();
    const admin = adminClient();
    const tables = [
      "brief_versions",
      "brief_approval_events",
      "assessment_declarations",
    ];

    // There is something to hide: each table holds rows for this application.
    for (const table of tables) {
      const { count } = await admin
        .from(table)
        .select("id", { count: "exact", head: true })
        .eq("application_id", state.applicationId!);
      expect(count ?? 0, table).toBeGreaterThan(0);
    }

    const ministry = await signedInClient(
      state.ministry.email,
      state.ministry.password,
    );
    const donor = await signedInClient(state.donor.email, state.donor.password);
    const anonymous = createClient(supabaseUrl(), anonKey(), {
      auth: { persistSession: false },
    });

    for (const [who, client] of [
      ["ministry", ministry],
      ["donor", donor],
      ["anonymous", anonymous],
    ] as const) {
      for (const table of tables) {
        const { data } = await client.from(table).select("*");
        expect(data ?? [], `${who} read ${table}`).toHaveLength(0);
      }
    }

    // Staff read them through their session, but cannot write or rewrite them.
    const reviewer = await signedInClient(
      state.reviewer.email,
      state.reviewer.password,
    );
    const { data: staffRows } = await reviewer
      .from("brief_versions")
      .select("id")
      .eq("application_id", state.applicationId!);
    expect(staffRows?.length ?? 0).toBeGreaterThan(0);
    const forged = await reviewer.from("assessment_declarations").insert({
      application_id: state.applicationId!,
      declarant_id: state.reviewer.userId,
      has_disqualifying_conflict: false,
      relationships: "None",
      role: "second_reviewer",
      stage: "brief_approval",
    });
    expect(forged.error).not.toBeNull();
    const rewritten = await reviewer
      .from("brief_approval_events")
      .delete()
      .eq("application_id", state.applicationId!)
      .select("id");
    expect(rewritten.data ?? []).toHaveLength(0);
    const { count: eventCount } = await admin
      .from("brief_approval_events")
      .select("id", { count: "exact", head: true })
      .eq("application_id", state.applicationId!);
    expect(eventCount ?? 0).toBeGreaterThan(0);
  });

  // Last: a declared conflict stops this reviewer on this application for good.
  test("a reviewer who declares a conflict is refused, and the declaration is kept", async ({
    page,
  }) => {
    const state = loadRunState();
    const applicationId = state.applicationId!;
    const before = await brief(applicationId);

    await signIn(
      page,
      state.reviewer,
      `/applications/${applicationId}/brief/review`,
    );
    await declareConflict(
      page,
      "second_reviewer",
      "E2E fixture: I volunteer with this ministry.",
    );
    await page
      .getByLabel("Notes for the author")
      .fill("E2E: fixture send-back.");
    await page.getByRole("button", { name: "Send back with notes" }).click();
    await expect(
      page.getByText(
        "You declared a conflict of interest, so you cannot act on this assessment. Your declaration has been recorded.",
      ),
    ).toBeVisible({ timeout: 20_000 });

    // A later "no conflict" does not undo it.
    const retry = await page.request.post("/api/brief/approve", {
      data: {
        application_id: applicationId,
        declaration: {
          has_disqualifying_conflict: false,
          relationships: "None",
        },
        outcome: "changes_requested",
        review_note: "E2E: fixture send-back.",
      },
    });
    expect(retry.status()).toBe(403);

    const after = await brief(applicationId);
    expect(after?.review_outcome).toBe(before?.review_outcome);
    const { data: conflicts } = await adminClient()
      .from("assessment_declarations")
      .select("relationships")
      .eq("application_id", applicationId)
      .eq("declarant_id", state.reviewer.userId)
      .eq("has_disqualifying_conflict", true);
    expect(conflicts).toEqual([
      { relationships: "E2E fixture: I volunteer with this ministry." },
    ]);
  });
});

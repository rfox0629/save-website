import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { createClient } from "@supabase/supabase-js";

import {
  adminClient,
  anonKey,
  signedInClient,
  supabaseUrl,
} from "./support/env";
import {
  buildPublicBriefSummary,
  parseDonorBriefDocument,
} from "@/lib/donor-brief-view";
import { formatDay } from "@/lib/validity";

import {
  APPROVAL_BANNER,
  approvalRequest,
  approveAsSecondReviewer,
  listInLibrary,
  NO_CONFLICT,
  publicBriefPaths,
  publish,
  recordApproval,
  storedBrief as brief,
} from "./support/brief";
import { loadRunState, updateRunState } from "./support/identities";
import {
  BOARD_ANSWER,
  DILIGENCE_ANSWER,
  DISCLOSED_LEGAL_ACTION,
  resetMockOpenAI,
  setMockAlignmentStatus,
} from "./support/fixtures";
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

/** The ministry's description, as the author writes it (and later revises it). */
const DESCRIPTION_TEXT = "trains volunteers to lead discipleship groups";

/** The approved commendation and caution: in the Brief, never on a library card (F-6). */
const COMMENDATION_TEXT = "E2E: consistent leadership character";
const CAUTION_TEXT = "E2E: small independent board";
/** The second one, which the public summary only counts (M-12). */
const SECOND_CAUTION_TEXT = "E2E: relies on two large gifts";

/** The author's own Voice Alignment statement, the only Voice Alignment donors read (F-4). */
const VA_STATEMENT =
  "E2E fixture: staff and people outside the ministry describe the same faithful ministry.";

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

/**
 * Raw check codes, staff notes, a disclosed risk, a board member's answer and
 * a reviewer's diligence answer, none of which a donor reads (N21, M-4, M-6).
 */
const INTERNAL_CHECK_TEXT = [
  BOARD_ANSWER,
  DILIGENCE_ANSWER,
  DISCLOSED_LEGAL_ACTION,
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
    // No level is chosen for the author. This one is what the score of 71
    // indicates, so it needs no reasons of its own (M-2).
    const level = page.getByLabel("Recommendation level");
    await expect(level).toHaveValue("");
    await level.selectOption("Recommended");
    await page.getByPlaceholder("Commendation 1").fill(COMMENDATION_TEXT);
    await page.getByPlaceholder("Caution 1").fill(CAUTION_TEXT);
    await page.getByPlaceholder("Caution 2").fill(SECOND_CAUTION_TEXT);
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
          "You wrote some or all of this brief, so you cannot be its second reviewer.",
        )
        .first(),
    ).toBeVisible();

    await page.goto(`/applications/${state.applicationId}/brief/review`);
    await expect(
      page.getByText("You wrote some or all of this Brief"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Approve this Brief" }),
    ).toHaveCount(0);

    // Going around the screen, with everything it would send, is refused too.
    const direct = await page.request.post("/api/brief/approve", {
      data: await approvalRequest(state.applicationId!),
    });
    expect(direct.status()).toBe(403);
    expect((await direct.json()).error).toContain(
      "The author of a Brief cannot be its second reviewer.",
    );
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
    await expect(page.getByText(APPROVAL_BANNER)).toBeVisible();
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
        ...(await approvalRequest(state.applicationId!)),
        content_hash: "0".repeat(64),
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
    await recordApproval(page);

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
    await listInLibrary(page, state.applicationId!);
    await signOut(page);

    // Anyone: the public summary, at both addresses (M-12).
    const response = await page.goto(`/donors/${state.briefSlug}`);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(`/brief/${state.briefSlug}`);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: state.ministry.organizationName,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("The full Brief is for registered donors."),
    ).toBeVisible();

    const document = parseDonorBriefDocument(
      (await approvedSnapshot(state.applicationId!)).content,
    )!;
    expect(document.voiceAlignment).toBe(VA_STATEMENT);
    expect(document.cautions).toEqual([CAUTION_TEXT, SECOND_CAUTION_TEXT]);

    const anonymous = createClient(supabaseUrl(), anonKey(), {
      auth: { persistSession: false },
    });
    const { data: summary } = await anonymous.rpc("brief_public_summary", {
      p_slug: state.briefSlug!,
    });
    const today = new Date().toISOString().slice(0, 10);
    expect(summary.validity).toMatchObject({
      assessedOn: today,
      status: "current",
    });
    // The database sends exactly what the app and its previews call a summary.
    expect(summary).toEqual(
      buildPublicBriefSummary({
        document,
        slug: state.briefSlug!,
        validity: summary.validity,
      }),
    );

    const fullOnly = [
      SECOND_CAUTION_TEXT,
      document.voiceAlignment!,
      ...document.externalChecks.rows.map((row) => row.sentence),
    ];
    const inBoth = [
      document.summary!,
      ...document.commendations,
      CAUTION_TEXT,
      formatDay(summary.validity.assessedOn),
      formatDay(summary.validity.nextReviewOn),
    ];
    const asHtml = (text: string) => text.replace(/'/g, "&#x27;");
    const neverShown = [
      ...AI_ONLY_TEXT,
      ...INTERNAL_CHECK_TEXT,
      "Consistent character (fixture)",
      "Trusted locally (fixture)",
      state.applicationId!,
    ];

    const path = `/brief/${state.briefSlug}`;
    const published = await page.request.get(path);
    expect(published.status()).toBe(200);
    expect(published.headers()["cache-control"]).toContain("no-store");
    expect(published.headers()["x-robots-tag"]).toContain("noindex");
    const summaryHtml = await published.text();
    for (const text of inBoth) {
      expect(summaryHtml, `missing: ${text}`).toContain(asHtml(text));
    }
    expect(summaryHtml).toContain('data-summary-cautions="2"');
    expect(summaryHtml).not.toMatch(/flagged/i);
    expectNoneOf(summaryHtml, path, [
      ...neverShown,
      ...fullOnly,
      ...fullOnly.map(asHtml),
    ]);

    // The full address sends a visitor away without a word of the Brief.
    const redirected = await page.request.get(`/donors/${state.briefSlug}`, {
      maxRedirects: 0,
    });
    expect(redirected.status()).toBe(307);
    expectNoneOf(await redirected.text(), "the redirect", [
      state.ministry.organizationName,
      ...fullOnly,
    ]);

    // A signed-in ministry, this one included, reads the same summary.
    await signIn(page, state.ministry, "/portal");
    const portal = await serverResponse(page, "/portal");
    expect(portal).toContain(`/brief/${state.briefSlug}`);
    expectNoneOf(
      await serverResponse(page, `/donors/${state.briefSlug}`),
      "the ministry's view",
      [...neverShown, ...fullOnly, ...fullOnly.map(asHtml)],
    );
    await signOut(page);

    // A donor reads exactly the approved Brief.
    await signIn(page, state.donor, `/donors/${state.briefSlug}`);
    await expect(page).toHaveURL(`/donors/${state.briefSlug}`);
    await expect(
      page.getByRole("button", { name: "Print brief" }),
    ).toBeVisible();
    const full = await page.request.get(`/donors/${state.briefSlug}`);
    expect(full.headers()["cache-control"]).toContain("no-store");
    expect(full.headers()["x-robots-tag"]).toContain("noindex");
    const fullHtml = await full.text();
    for (const text of [...inBoth, ...fullOnly]) {
      expect(fullHtml, `missing: ${text}`).toContain(asHtml(text));
    }
    expect(fullHtml).not.toMatch(/flagged/i);
    expectNoneOf(fullHtml, "the full Brief", neverShown);
  });

  test("only a donor or staff session gets the full Brief from the database (M-12)", async () => {
    const state = loadRunState();
    const slug = { p_slug: state.briefSlug! };
    const anonymous = createClient(supabaseUrl(), anonKey(), {
      auth: { persistSession: false },
    });
    const ministry = await signedInClient(state.ministry);

    for (const [who, client] of [
      ["anonymous", anonymous],
      ["ministry", ministry],
    ] as const) {
      for (const answer of [
        await client.rpc("brief_full", slug),
        await client.rpc("brief_library"),
      ]) {
        expect(answer.error, who).not.toBeNull();
        expect(answer.data, who).toBeNull();
      }
      const open = await client.rpc("brief_public_summary", slug);
      expect(open.error, who).toBeNull();
      expect(JSON.stringify(open.data), who).not.toContain(VA_STATEMENT);
    }

    for (const reader of [state.donor, state.reviewer]) {
      const client = await signedInClient(reader);
      const { data, error } = await client.rpc("brief_full", slug);
      expect(error).toBeNull();
      expect(JSON.stringify(data)).toContain(VA_STATEMENT);
    }
  });

  test("a donor sees the library card, and nothing internal reaches the donor's browser", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.donor, "/donors");
    await expect(
      page.getByRole("heading", { name: "Assessed Ministries" }),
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
      SECOND_CAUTION_TEXT,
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

    // A new synthesis is a new suggestion, whatever status it carries: the
    // Brief donors read is unchanged until a reviewer confirms another one.
    await setMockAlignmentStatus("misaligned");
    try {
      const regenerated = await page.request.post(
        `/api/applications/${applicationId}/voice-alignment/summary`,
      );
      expect(regenerated.status()).toBe(200);
    } finally {
      await resetMockOpenAI();
    }

    const after = await brief(applicationId);
    expect(after?.approved_by).toBe(state.reviewer.userId);
    expect(after?.published).toBe(true);
    expect((await approvedSnapshot(applicationId)).content_hash).toBe(
      before.content_hash,
    );

    // The reviewer reads the new synthesis and keeps the status, with a
    // reason because the AI suggested another. That changes nothing either.
    await page.goto(`/applications/${applicationId}/voice-alignment`);
    await expect(page.getByText("AI suggestion: Misaligned")).toBeVisible();
    await expect(
      page.getByText(/confirmed Aligned for an earlier synthesis/),
    ).toBeVisible();
    await page.getByLabel("Status you confirm").selectOption("aligned");
    const confirm = page.getByRole("button", { name: "Confirm status" });
    await expect(confirm).toBeDisabled();
    await page
      .getByLabel("Why")
      .fill("E2E fixture: the five responses describe the same ministry.");
    await confirm.click();
    await expect(
      page.getByText(/^Confirmed by E2E Brief Author on /),
    ).toBeVisible({
      timeout: 20_000,
    });
    expect((await brief(applicationId))?.published).toBe(true);

    await signOut(page);
    await signIn(page, state.donor, "/donors");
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
      "published",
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
    expect(history[3].version_id).toBe(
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

    const ministry = await signedInClient(state.ministry);
    const donor = await signedInClient(state.donor);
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

    // Staff read them on SAVE's pages. Their session cannot write or rewrite
    // them.
    const reviewer = await signedInClient(state.reviewer);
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
        declaration: NO_CONFLICT,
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

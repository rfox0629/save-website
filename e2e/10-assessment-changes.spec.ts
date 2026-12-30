import { randomBytes, randomUUID } from "node:crypto";

import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
} from "@playwright/test";

import {
  approvalRequest,
  approveAndPublish,
  approveAsSecondReviewer,
  NO_CONFLICT,
  publicBriefPaths,
  storedBrief,
} from "./support/brief";
import { adminClient, signedInClient } from "./support/env";
import {
  resetMockOpenAI,
  setMockAlignmentStatus,
  tinyPdf,
} from "./support/fixtures";
import {
  loadRunState,
  type Identity,
  type RunState,
} from "./support/identities";
import { createStaff } from "./support/staff";
import { signIn } from "./support/ui";

/**
 * Stage 10 — a published Brief when the assessment behind it changes (USA-381).
 *
 * Each material change is saved together with its history entry, the withdrawal
 * of approval and the unpublishing, or not at all. Donors read the approved
 * Brief or nothing: never an outdated one. Scores and evidence change only
 * with a written reason, and nothing a colleague or a ministry gave SAVE is
 * overwritten. The same rules under two real database connections, and when a
 * step fails, are tested in supabase/tests.
 */
test.describe.configure({ mode: "serial" });

const REASON = "E2E fixture: the reviewer read the evidence again.";
const RATIONALE =
  "E2E fixture: the new board has met monthly for a year, which the score does not count.";

let state: RunState;
let applicationId: string;
let slug: string;
/** Each person in a browser of their own. */
let lead: BrowserContext;
let reviewer: BrowserContext;
let donor: BrowserContext;
let anyone: BrowserContext;
let reviewerId: string;

test.beforeAll(async ({ browser }) => {
  state = loadRunState();
  applicationId = state.applicationId!;
  slug = state.briefSlug!;
  // The first reviewer has declared a conflict on this application (stage 5).
  const second = await createStaff({
    displayName: "E2E Second Reviewer",
    email: `e2e-second-reviewer-${state.runId}@example.test`,
    password: `E2e-${randomBytes(12).toString("base64url")}`,
    role: "reviewer",
  });
  reviewerId = second.userId!;

  const open = async (identity: Identity, path: string) => {
    const context = await browser.newContext();
    await signIn(await context.newPage(), identity, path);
    return context;
  };
  lead = await open(state.author, "/dashboard");
  reviewer = await open(second, "/dashboard");
  donor = await open(state.donor, "/donors");
  anyone = await browser.newContext();
});

test.afterAll(async () => {
  await resetMockOpenAI();
  await Promise.all(
    [lead, reviewer, donor, anyone].map((context) => context?.close()),
  );
});

const staffApi = (path: string) => `/api/applications/${applicationId}/${path}`;

async function ensurePublished() {
  if (!(await storedBrief(applicationId))?.published) {
    await approveAndPublish(applicationId, {
      lead: lead.request,
      reviewer: reviewer.request,
    });
  }

  const brief = (await storedBrief(applicationId))!;
  await expectDonorsRead(brief.versions[0].content);
  return brief;
}

/** What donors and the public get: exactly this Brief, or nothing of it. */
async function expectDonorsRead(content: { headline: string } | null) {
  const { headline } = content ?? (await storedBrief(applicationId))!;

  for (const path of publicBriefPaths(slug)) {
    const response = await anyone.request.get(path);
    const html = await response.text();
    expect(response.status(), path).toBe(content ? 200 : 404);
    expect(html.includes(headline!), path).toBe(Boolean(content));
    expect(html.includes(state.ministry.organizationName), path).toBe(
      Boolean(content),
    );
  }

  const library = await (await donor.request.get("/donors")).text();
  expect(library.includes(slug), "the donor library").toBe(Boolean(content));
}

/** Everything on record about this assessment, oldest first. */
async function record() {
  const admin = adminClient();
  const [approvals, audit, brief] = await Promise.all([
    admin
      .from("brief_approval_events")
      .select("event, reason, version_id, actor_id, created_at")
      .eq("application_id", applicationId)
      .order("created_at"),
    admin
      .from("staff_audit_events")
      .select("action, reason, actor_id, occurred_at, details")
      .eq("application_id", applicationId)
      .order("occurred_at"),
    storedBrief(applicationId),
  ]);

  return { approvals: approvals.data!, audit: audit.data!, brief: brief! };
}

async function find(table: string, columns: string, match: object) {
  const { data, error } = await adminClient()
    .from(table)
    .select(columns)
    .match({ application_id: applicationId, ...match })
    .limit(1)
    .single();
  expect(error, table).toBeNull();

  return data as unknown as Record<string, string>;
}

const override = (request: APIRequestContext, score: number, note = REASON) =>
  request.post(staffApi("scores/override"), {
    data: { category: "fruit", note, score },
  });

/** Confirms a status for the synthesis as it stands, as its page would. */
async function confirmVoiceAlignment(
  request: APIRequestContext,
  status: string,
) {
  const { generated_at } = await find(
    "voice_alignment_summaries",
    "generated_at",
    {},
  );

  return request.patch(staffApi("voice-alignment/summary"), {
    data: {
      generated_at: new Date(generated_at).toISOString(),
      note: REASON,
      status,
    },
  });
}

test("a score override needs a reason, and keeps the score it replaced", async () => {
  const { data: before } = await adminClient()
    .from("scores")
    .select("*")
    .eq("application_id", applicationId)
    .order("calculated_at", { ascending: false })
    .limit(1)
    .single();
  const page = await lead.newPage();
  await page.goto(`/applications/${applicationId}`);
  const scoring = page.locator("#scoring");
  const apply = scoring.getByRole("button", { name: "Apply override" });

  await scoring.getByLabel("Category").selectOption("leadership");
  await scoring.getByLabel("Score", { exact: true }).fill("0");
  await expect(apply).toBeDisabled();
  await scoring.getByLabel("Override reason").fill("Too short");
  await expect(apply).toBeDisabled();
  // Going around the form is refused by the database.
  const unexplained = await override(lead.request, 1, "Too short");
  expect(unexplained.status()).toBe(400);
  expect((await unexplained.json()).error).toContain(
    "needs a written reason of at least 10 characters",
  );

  await scoring.getByLabel("Override reason").fill(REASON);
  await apply.click();
  await expect(
    page.locator("#history tr", { hasText: "Score overridden" }).first(),
  ).toContainText(REASON, { timeout: 20_000 });
  await page.close();

  const { audit } = await record();
  expect(audit[audit.length - 1]).toMatchObject({
    action: "score_overridden",
    actor_id: state.author.userId,
    details: { category: "leadership", to: 0 },
    reason: REASON,
  });
  // The score that was replaced is kept as it was.
  const { data: kept } = await adminClient()
    .from("assessment_record_history")
    .select("previous")
    .eq("application_id", applicationId)
    .eq("table_name", "scores")
    .order("replaced_at", { ascending: false })
    .limit(1)
    .single();
  expect(kept!.previous).toEqual(before);
});

test("a level that is not the one the score indicates needs reasons, which the second reviewer approves and donors read (M-2)", async () => {
  // The Brief says Recommended; the score no longer does.
  const review = await reviewer.newPage();
  await review.goto(`/applications/${applicationId}/brief/review`);
  await expect(review.locator("[data-approval-basis]")).toContainText(
    "The level differs from what the score indicates.",
  );
  const refused = await reviewer.request.post("/api/brief/approve", {
    data: await approvalRequest(applicationId),
  });
  expect(refused.status()).toBe(400);
  expect((await refused.json()).error).toContain(
    "differs from the level the score indicates",
  );

  const editor = await lead.newPage();
  await editor.goto(`/applications/${applicationId}/brief`);
  await editor.getByLabel("Recommendation rationale").fill(RATIONALE);
  await editor.getByRole("button", { name: "Save draft" }).click();
  await expect(editor.getByText("Draft saved.")).toBeVisible({
    timeout: 20_000,
  });
  await editor.close();

  await review.reload();
  await expect(
    review.locator("[data-staff-frame] [data-save-brief]"),
  ).toContainText(RATIONALE);
  await review.close();

  await ensurePublished();
  for (const path of publicBriefPaths(slug)) {
    const html = await (await anyone.request.get(path)).text();
    expect(html, path).toContain(RATIONALE);
    // The reasons for the override stay inside SAVE.
    expect(html, path).not.toContain(REASON);
  }
});

/** What each change is, the entry it leaves, and why approval is withdrawn. */
const MATERIAL_CHANGES: Array<{
  audit: string | null;
  make: (staff: APIRequestContext) => Promise<APIResponse>;
  name: string;
  reason: string;
}> = [
  {
    audit: "external_check_saved",
    make: (staff) =>
      staff.post(staffApi("external-checks"), {
        data: {
          source: "website",
          status: "pass",
          summary: "E2E fixture: a reviewer read the site.",
        },
      }),
    name: "an external check a reviewer recorded",
    reason: "the website external check was changed",
  },
  {
    audit: "engagement_added",
    make: (staff) =>
      staff.post(staffApi("diligence"), {
        data: {
          concerns: ["E2E fixture: staff turnover."],
          kind: "shared_meal",
          occurredOn: "2026-12-01",
          status: "completed",
        },
      }),
    name: "time with leadership that found something new",
    reason: "the record of time with leadership changed",
  },
  {
    audit: "relational_exception_set",
    make: (staff) =>
      staff.post(staffApi("diligence"), {
        data: { action: "set_exception", reason: REASON },
      }),
    name: "an exception to in-person time",
    reason: "the exception to in-person time with leadership changed",
  },
  {
    audit: "risk_flag_resolved",
    make: async (staff) => {
      const flag = await find("risk_flags", "id", { resolved: false });
      return staff.post(staffApi(`flags/${flag.id}/resolve`), {
        data: { resolution_notes: REASON },
      });
    },
    name: "a resolved risk flag",
    reason: "a risk flag was resolved",
  },
  {
    audit: "document_reviewed",
    make: async (staff) => {
      const document = await find("documents", "id", { reviewed: false });
      return staff.post(staffApi(`documents/${document.id}/review`), {
        data: { reviewed: true },
      });
    },
    name: "the last document reviewed, which the Brief says",
    reason: "the documents reviewed changed",
  },
  {
    audit: "voice_alignment_status_confirmed",
    make: (staff) => confirmVoiceAlignment(staff, "partially_aligned"),
    name: "another Voice Alignment status confirmed by a reviewer",
    reason: "the confirmed Voice Alignment status changed",
  },
  {
    audit: "score_overridden",
    make: (staff) => override(staff, 9),
    name: "a score override",
    reason: "the fruit score was overridden from 7 to 9",
  },
  {
    audit: null,
    make: async (staff) => {
      const { data: saved } = await adminClient()
        .from("donor_briefs")
        .select(
          "cautions, commendations, headline, include_voice_alignment, ministry_description, rationale, recommendation_level, voice_alignment_statement",
        )
        .eq("application_id", applicationId)
        .single();
      return staff.post("/api/brief", {
        data: {
          action: "save",
          application_id: applicationId,
          expected: saved,
          wording: { ...saved, headline: "E2E fixture brief: edited again" },
        },
      });
    },
    name: "an edit to the Brief's wording",
    reason: "donor-facing content changed (headline)",
  },
  {
    audit: "evaluation_recorded",
    make: (staff) => staff.post(`/api/vetting/${applicationId}/run`),
    name: "a new evaluation",
    reason: "the external checks and score were run again",
  },
];

for (const change of MATERIAL_CHANGES) {
  test(`donors never read a Brief outdated by ${change.name}`, async () => {
    const published = await ensurePublished();
    const before = await record();

    const response = await change.make(lead.request);
    expect(response.status(), await response.text()).toBe(200);
    // An evaluation gathers its results first, then records them all at once.
    await expect
      .poll(async () => (await storedBrief(applicationId))?.published, {
        timeout: 60_000,
      })
      .toBe(false);
    await expectDonorsRead(null);

    // One withdrawal of the version donors were reading, and one entry for
    // the change, in the same transaction and by the same person.
    const after = await record();
    expect(after.brief).toMatchObject({
      approved_by: null,
      approved_version_id: null,
    });
    const withdrawals = after.approvals.slice(before.approvals.length);
    expect(withdrawals).toEqual([
      expect.objectContaining({
        actor_id: state.author.userId,
        event: "withdrawn",
        reason: change.reason,
        version_id: published.approved_version_id,
      }),
    ]);
    const entries = after.audit.slice(before.audit.length);
    expect(entries.map((entry) => entry.action)).toEqual(
      change.audit ? [change.audit] : [],
    );
    for (const entry of entries) {
      expect(entry).toMatchObject({
        actor_id: state.author.userId,
        occurred_at: withdrawals[0].created_at,
      });
    }

    // The version donors read before is still on record, word for word.
    expect(
      after.brief.versions.find(
        ({ id }) => id === published.approved_version_id,
      ),
    ).toEqual(published.versions[0]);
  });
}

test("work that changes nothing a Brief rests on leaves it published (F-7)", async () => {
  const published = await ensurePublished();
  const before = await record();
  await setMockAlignmentStatus("misaligned");

  for (const [path, data] of [
    ["notes", { note: "E2E fixture: another internal note." }],
    ["assign-reviewer", { reviewer_id: reviewerId }],
    ["ai-summary", {}],
    // A new synthesis is a suggestion until a reviewer confirms it (P-2).
    ["voice-alignment/summary", {}],
  ] as const) {
    const response = await lead.request.post(staffApi(path), { data });
    expect(response.status(), path).toBe(200);
  }
  const document = await find("documents", "id", {});
  const opened = await lead.request.get(
    staffApi(`documents/${document.id}/open`),
    { maxRedirects: 0 },
  );
  expect(opened.status()).toBeGreaterThanOrEqual(300);
  expect(opened.status()).toBeLessThan(400);

  const after = await record();
  expect(after.approvals).toEqual(before.approvals);
  expect(after.brief).toEqual(published);
  await expectDonorsRead(published.versions[0].content);
  // Opening a ministry's document is on record all the same.
  expect(after.audit[after.audit.length - 1].action).toBe("document_opened");

  // The Brief includes Voice Alignment, and its synthesis is no longer the one
  // a reviewer confirmed: the next approval waits for that.
  const edited = await override(lead.request, 8);
  expect(edited.status()).toBe(200);
  const unconfirmed = await reviewer.request.post("/api/brief/approve", {
    data: await approvalRequest(applicationId),
  });
  expect(unconfirmed.status()).toBe(400);
  expect((await unconfirmed.json()).error).toContain(
    "no reviewer has confirmed the status of the latest responses",
  );
  const confirmed = await confirmVoiceAlignment(lead.request, "misaligned");
  expect(confirmed.status()).toBe(200);
});

test("an approval or publication sent at the same moment as a change leaves nothing outdated", async () => {
  for (const score of [1, 2, 3]) {
    const data = await approvalRequest(applicationId);
    const [approval, change] = await Promise.all([
      reviewer.request.post("/api/brief/approve", { data }),
      override(lead.request, score),
    ]);
    // Approved first and withdrawn by the change, or refused after it.
    expect([200, 409]).toContain(approval.status());
    expect(change.status()).toBe(200);
    expect(await storedBrief(applicationId)).toMatchObject({
      approved_by: null,
      published: false,
    });
  }

  for (const score of [4, 5, 6]) {
    const approval = await reviewer.request.post("/api/brief/approve", {
      data: await approvalRequest(applicationId),
    });
    expect(approval.status(), await approval.text()).toBe(200);
    const [publication, change] = await Promise.all([
      lead.request.post("/api/brief", {
        data: {
          action: "publish",
          application_id: applicationId,
          declaration: NO_CONFLICT,
        },
      }),
      override(lead.request, score),
    ]);
    expect([200, 400, 409]).toContain(publication.status());
    expect(change.status()).toBe(200);
    expect(await storedBrief(applicationId)).toMatchObject({
      approved_by: null,
      published: false,
    });
    await expectDonorsRead(null);
  }
});

test("two people editing one Brief lose nothing", async () => {
  const [first, second] = await Promise.all([lead.newPage(), lead.newPage()]);
  await Promise.all(
    [first, second].map((page) =>
      page.goto(`/applications/${applicationId}/brief`),
    ),
  );
  const theirs = "E2E fixture brief: the first editor's headline";
  const mine = "E2E fixture brief: the second editor's headline";
  const caution = "E2E: the first editor's caution";
  const description = "E2E fixture: the second editor's description.";

  await first.getByLabel("Headline").fill(theirs);
  await first.getByPlaceholder("Caution 1").fill(caution);
  await first.getByRole("button", { name: "Save draft" }).click();
  await expect(first.getByText("Draft saved.")).toBeVisible({
    timeout: 20_000,
  });
  await first.close();

  // The second editor started from the earlier text. Nothing is overwritten,
  // and nothing they typed is lost.
  await second.getByLabel("Headline").fill(mine);
  await second.getByLabel("Ministry description").fill(description);
  await second.getByRole("button", { name: "Save draft" }).click();
  const notice = second.locator("[data-brief-collision]");
  await expect(notice).toContainText("You both changed the headline.", {
    timeout: 20_000,
  });
  await expect(notice).toContainText(theirs);
  await expect(notice).toContainText(
    "Now in the form from the saved Brief: cautions",
  );
  await expect(second.getByLabel("Headline")).toHaveValue(mine);
  await expect(second.getByLabel("Ministry description")).toHaveValue(
    description,
  );
  await expect(second.getByPlaceholder("Caution 1")).toHaveValue(caution);
  expect((await storedBrief(applicationId))?.headline).toBe(theirs);

  await second.getByRole("button", { name: "Use the saved headline" }).click();
  await expect(second.getByLabel("Headline")).toHaveValue(theirs);
  await second.getByRole("button", { name: "Save draft" }).click();
  await expect(second.getByText("Draft saved.")).toBeVisible({
    timeout: 20_000,
  });
  await second.close();

  const { data: saved } = await adminClient()
    .from("donor_briefs")
    .select("cautions, headline, ministry_description")
    .eq("application_id", applicationId)
    .single();
  expect(saved).toEqual({
    cautions: [caution],
    headline: theirs,
    ministry_description: description,
  });
});

test("SAVE's decision closes uploads, and only a documented reopening lets a ministry add to them (M-11)", async ({
  page,
}) => {
  const admin = adminClient();
  const ministry = await signedInClient(state.ministry);
  const documents = async () =>
    (
      await admin
        .from("documents")
        .select("*")
        .eq("application_id", applicationId)
        .order("uploaded_at")
    ).data!;
  /** Around the page: straight to storage and to the documents table. */
  const expectClosed = async () => {
    const path = `${state.organizationId}/documents/other/${randomUUID()}-late.pdf`;
    const file = await ministry.storage
      .from("ministry-documents")
      .upload(path, tinyPdf("late"), { contentType: "application/pdf" });
    expect(file.error, "the file").not.toBeNull();
    const row = await ministry.from("documents").insert({
      application_id: applicationId,
      document_type: "other",
      file_name: "late.pdf",
      storage_path: path,
    });
    expect(row.error, "its record").not.toBeNull();
  };

  await ensurePublished();
  const reviewed = await documents();
  await signIn(page, state.ministry, "/portal/documents");
  await expect(page.locator("[data-uploads-closed]")).toBeVisible();
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expectClosed();

  // A reviewer reopens uploads, with a reason.
  const workspace = await reviewer.newPage();
  await workspace.goto(`/applications/${applicationId}`);
  const evidence = workspace.locator("[data-evidence-collection]");
  const reopen = evidence.getByRole("button", {
    name: "Reopen evidence collection",
  });
  const reason = evidence.getByLabel(
    "Reason for reopening evidence collection",
  );
  await expect(reopen).toBeDisabled();
  await reason.fill("Too short");
  await expect(reopen).toBeDisabled();
  const unexplained = await reviewer.request.post(staffApi("evidence"), {
    data: { open: true, reason: "Too short" },
  });
  expect(unexplained.status()).toBe(400);
  await reason.fill(REASON);
  await reopen.click();
  await expect(evidence).toHaveAttribute("data-evidence-collection", "open", {
    timeout: 20_000,
  });
  await expectDonorsRead(null);
  const reopened = await record();
  expect(reopened.audit[reopened.audit.length - 1]).toMatchObject({
    action: "evidence_reopened",
    actor_id: reviewerId,
    reason: REASON,
  });
  expect(reopened.approvals[reopened.approvals.length - 1]).toMatchObject({
    actor_id: reviewerId,
    event: "withdrawn",
    reason: `evidence collection was reopened: ${REASON}`,
  });

  // The ministry adds a document. What SAVE reviewed stays as it was.
  await page.reload();
  await page.getByLabel("Choose file").setInputFiles({
    buffer: tinyPdf("a correction"),
    mimeType: "application/pdf",
    name: "e2e-correction.pdf",
  });
  await page.getByRole("button", { name: "Upload document" }).click();
  await expect(page.getByText("e2e-correction.pdf").first()).toBeVisible({
    timeout: 20_000,
  });
  const now = await documents();
  expect(now).toHaveLength(reviewed.length + 1);
  expect(now.slice(0, -1)).toEqual(reviewed);
  await workspace.reload();
  await expect(workspace.getByText("Added after the decision")).toHaveCount(1);

  // The reviewer approves the Brief as it now reads. That alone does not bring
  // it back: SAVE decides again first, which closes uploads.
  await approveAsSecondReviewer(workspace, applicationId);
  await workspace.close();
  const publish = () =>
    lead.request.post("/api/brief", {
      data: {
        action: "publish",
        application_id: applicationId,
        declaration: NO_CONFLICT,
      },
    });
  const early = await publish();
  expect(early.status()).toBe(400);
  expect((await early.json()).error).toContain("Evidence collection is open");
  const decision = await lead.request.post(staffApi("decision"), {
    data: {
      decision: "approved",
      declaration: NO_CONFLICT,
      notes: "E2E fixture: approved again after reading the correction.",
    },
  });
  expect(decision.status(), await decision.text()).toBe(200);
  await expectClosed();
  const again = await publish();
  expect(again.status(), await again.text()).toBe(200);
  await expectDonorsRead(
    (await storedBrief(applicationId))!.versions[0].content,
  );
});

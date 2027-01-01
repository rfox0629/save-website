// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  recordSaveDecision,
  reportMaterialChange,
  setEvidenceCollection,
} from "@/lib/decision";
import { changeDecline } from "@/lib/decline";
import { DECLARED_CONFLICT_MESSAGE } from "@/lib/declaration-shared";
import {
  saveDiligenceEngagement,
  setRelationalDiligenceException,
} from "@/lib/diligence";
import {
  assignReviewer,
  createReviewerNote,
  markDocumentReviewed,
  openDocument,
  overrideCategoryScore,
  resolveRiskFlag,
  saveExternalCheck,
  updateApplicationStatus,
} from "@/lib/review";
import { APP, briefInputs, supabase } from "@/lib/supabase.fixture";
import { confirmVoiceAlignmentStatus } from "@/lib/voice-alignment";

/**
 * Every staff change to an assessment is one call of one database function,
 * with the reviewer's identity from the session, their reason, and the Brief
 * the change will give. Nothing is written beside it, so an approval can never
 * outlive a change it did not cover (USA-381).
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

const REASON = "E2E fixture: the bylaws show it.";
const CLEAR = { has_disqualifying_conflict: false, relationships: "None" };

const website = {
  checked_at: "2026-11-20T00:00:00.000Z",
  id: "check-1",
  raw_status: "not_configured",
  recorded_by_reviewer: false,
  source: "website",
  status: "flag",
};

/** What the page sends about the check it shows. */
const shown = { checkId: website.id, expectedCheckedAt: website.checked_at };

beforeEach(() => {
  supabase.reset();
  supabase.tables.documents = [
    {
      application_id: APP,
      document_type: "audit",
      file_name: "e2e-audit.pdf",
      id: "doc-1",
      reviewed: false,
      storage_path: "org-1/e2e-audit.pdf",
    },
  ];
});

describe("each change is one database call", () => {
  it.each<
    [
      name: string,
      run: () => Promise<unknown>,
      params: Record<string, unknown>,
      record?: Record<string, unknown>,
    ]
  >([
    [
      "application_set_status",
      () =>
        updateApplicationStatus({
          applicationId: APP,
          expectedStatus: "vetting_submitted",
          status: "under_review",
        }),
      { p_expected_status: "vetting_submitted", p_status: "under_review" },
      { application_status: "under_review" },
    ],
    [
      "assessment_override_score",
      () =>
        overrideCategoryScore({
          applicationId: APP,
          category: "governance",
          note: REASON,
          score: "15",
        }),
      { p_category: "governance", p_reason: REASON, p_score: 15 },
      {},
    ],
    [
      "assessment_resolve_flag",
      () =>
        resolveRiskFlag({
          applicationId: APP,
          flagId: "flag-1",
          resolutionNotes: REASON,
        }),
      { p_flag_id: "flag-1", p_note: REASON },
      { open_flags: 0 },
    ],
    [
      "assessment_review_document",
      () =>
        markDocumentReviewed({
          applicationId: APP,
          documentId: "doc-1",
          reviewed: true,
        }),
      { p_document_id: "doc-1", p_reviewed: true },
      { unreviewed_documents: 0 },
    ],
    [
      "assessment_add_note",
      () => createReviewerNote({ applicationId: APP, note: REASON }),
      { p_ministry_facing: false, p_note: REASON, p_section: null },
      { notes: 2 },
    ],
    [
      "assessment_save_engagement",
      () =>
        saveDiligenceEngagement(APP, null, {
          kind: "shared_meal",
          occurredOn: "2026-12-01",
          status: "completed",
        }),
      {
        p_engagement_id: null,
        p_fields: expect.objectContaining({
          kind: "shared_meal",
          status: "completed",
        }),
      },
      {},
    ],
    [
      "evidence_collection_set",
      () =>
        setEvidenceCollection({
          applicationId: APP,
          open: true,
          reason: REASON,
        }),
      { p_open: true, p_reason: REASON },
      {},
    ],
    [
      "assessment_report_material_change",
      () => reportMaterialChange({ applicationId: APP, reason: REASON }),
      { p_reason: REASON },
      {},
    ],
    [
      "voice_alignment_confirm_status",
      () =>
        confirmVoiceAlignmentStatus(APP, {
          generatedAt: "2026-12-20T00:00:00.000Z",
          note: REASON,
          status: "misaligned",
        }),
      {
        p_generated_at: "2026-12-20T00:00:00.000Z",
        p_note: REASON,
        p_status: "misaligned",
      },
      {},
    ],
  ])("%s", async (name, run, params, record) => {
    const actor = supabase.signInAs("reviewer");
    await run();

    const call = supabase.onlyCall(name);
    expect(call).toMatchObject({
      ...params,
      p_actor: actor,
      p_application_id: APP,
    });
    expect(call.p_plan!.inputs).toEqual({
      ...briefInputs(),
      record: { ...briefInputs().record, ...record },
    });
    expect(supabase.writes).toEqual([]);
  });

  it("application_assign_reviewer, which no Brief depends on", async () => {
    supabase.signInAs("reviewer");
    await assignReviewer({ applicationId: APP, reviewerId: "reviewer-1" });

    expect(supabase.onlyCall("application_assign_reviewer")).toMatchObject({
      p_reviewer_id: "reviewer-1",
    });
    expect(supabase.writes).toEqual([]);
  });

  it("a document already marked reviewed leaves the count alone", async () => {
    supabase.tables.documents[0].reviewed = true;
    supabase.signInAs("reviewer");
    await markDocumentReviewed({
      applicationId: APP,
      documentId: "doc-1",
      reviewed: true,
    });

    expect(
      supabase.onlyCall("assessment_review_document").p_plan!.inputs.record
        .unreviewed_documents,
    ).toBe(1);
  });
});

describe("a check a reviewer makes by hand", () => {
  const save = (change: Record<string, unknown> = {}) =>
    saveExternalCheck({
      applicationId: APP,
      expectedCheckedAt: null,
      note: REASON,
      source: "website",
      status: "pass",
      summary: "E2E fixture: reviewed.",
      ...change,
    });

  it("takes the place of the automated one, and reaches the Brief", async () => {
    supabase.inputs = briefInputs({ checks: [website] });
    supabase.signInAs("reviewer");
    await save(shown);

    const { p_check, p_plan } = supabase.onlyCall("assessment_save_check");
    expect(p_check).toMatchObject({
      id: "check-1",
      note: REASON,
      status: "pass",
    });
    expect(p_plan!.inputs.checks).toEqual([
      {
        ...website,
        checked_at: (p_check as typeof website).checked_at,
        recorded_by_reviewer: true,
        status: "pass",
      },
    ]);
    expect(p_plan!.document.externalChecks.rows[2]).toMatchObject({
      label: "Website",
      result: "Verified",
    });
    expect(supabase.writes).toEqual([]);
  });

  it("is a new check when there was none from that source", async () => {
    supabase.signInAs("reviewer");
    await save();

    const { p_check, p_plan } = supabase.onlyCall("assessment_save_check");
    const { id } = p_check as { id: string };
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(p_plan!.inputs.checks.map((check) => check.id)).toEqual([id]);
  });

  it("never replaces a result the reviewer has not seen", async () => {
    supabase.inputs = briefInputs({ checks: [website] });
    supabase.signInAs("reviewer");

    for (const change of [
      // A new run, or a colleague, has recorded it again since.
      { ...shown, expectedCheckedAt: "2026-11-19T00:00:00.000Z" },
      // It was replaced by another, or was never on this application.
      { ...shown, checkId: "check-9" },
      // There was none from this source when they opened the page.
      {},
    ]) {
      await expect(save(change)).rejects.toMatchObject({
        message: expect.stringContaining("changed since you opened it"),
        status: 409,
      });
    }
    expect(supabase.calls).toEqual([]);
  });

  it("saves nothing for a result that is not one", async () => {
    supabase.signInAs("reviewer");

    await expect(save({ status: "excellent" })).rejects.toThrow(
      /one of the listed results/,
    );
    expect(supabase.calls).toEqual([]);
  });
});

describe("a score override", () => {
  it.each([
    ["above the category maximum", "governance", 16],
    ["far above it", "external", 999],
    ["negative", "leadership", -5],
    ["fractional", "fruit", 7.5],
    ["not a number", "doctrine", "ten"],
    ["missing", "financial", undefined],
  ])("is refused when it is %s", async (_case, category, score) => {
    supabase.signInAs("reviewer");

    await expect(
      overrideCategoryScore({
        applicationId: APP,
        category,
        note: REASON,
        score,
      }),
    ).rejects.toThrow(/whole number from 0 to \d+/);
    expect(supabase.calls).toEqual([]);
  });

  it("is refused for the total, which nobody sets", async () => {
    supabase.signInAs("reviewer");

    await expect(
      overrideCategoryScore({
        applicationId: APP,
        category: "total_score",
        note: REASON,
        score: 5,
      }),
    ).rejects.toThrow("Choose a score category to override.");
    expect(supabase.calls).toEqual([]);
  });
});

describe("declining an application", () => {
  const change = (params: Record<string, unknown>) =>
    changeDecline({ action: null, applicationId: APP, ...params });

  it("is proposed by one person and approved by another, each with a declaration", async () => {
    supabase.signInAs("reviewer");
    await change({
      action: "propose",
      declaration: CLEAR,
      reasons: ` ${REASON} `,
    });
    expect(supabase.onlyCall("assessment_propose_decline")).toMatchObject({
      p_actor: { id: "reviewer-1" },
      p_application_id: APP,
      p_declaration: { relationships: "None" },
      p_reasons: REASON,
    });

    supabase.calls = [];
    supabase.signInAs("admin");
    await change({
      action: "approve",
      declaration: CLEAR,
      proposalId: "proposal-1",
    });
    expect(supabase.onlyCall("assessment_approve_decline")).toMatchObject({
      p_actor: { id: "admin-1" },
      p_declaration: { relationships: "None" },
      p_proposal_id: "proposal-1",
    });
    expect(supabase.writes).toEqual([]);
  });

  it("is sent back with a note, or withdrawn", async () => {
    supabase.signInAs("reviewer");
    await change({
      action: "send_back",
      declaration: CLEAR,
      note: REASON,
      proposalId: "proposal-1",
    });
    expect(supabase.onlyCall("assessment_send_back_decline")).toMatchObject({
      p_note: REASON,
      p_proposal_id: "proposal-1",
    });

    supabase.calls = [];
    await change({ action: "withdraw", proposalId: "proposal-1" });
    expect(supabase.onlyCall("assessment_withdraw_decline")).toMatchObject({
      p_proposal_id: "proposal-1",
    });
  });

  it.each(["propose", "approve", "send_back"])(
    "goes no further without a declaration, or with a conflict: %s",
    async (action) => {
      supabase.signInAs("admin");
      const params = {
        action,
        note: REASON,
        proposalId: "proposal-1",
        reasons: REASON,
      };

      await expect(change(params)).rejects.toThrow(/declaration/);
      expect(supabase.calls).toEqual([]);

      await expect(
        change({
          ...params,
          declaration: {
            has_disqualifying_conflict: true,
            relationships: "E2E fixture: a board member",
          },
        }),
      ).rejects.toThrow(DECLARED_CONFLICT_MESSAGE);
      expect(
        supabase.calls
          .map(({ name }) => name)
          .filter((name) => name.includes("decline")),
      ).toEqual([]);
    },
  );
});

describe("what only an administrator does", () => {
  const APPROVED_AT = "2026-12-20T10:00:00.123456+00:00";
  const decide = (change: Record<string, unknown> = {}) =>
    recordSaveDecision({
      applicationId: APP,
      approvedAt: APPROVED_AT,
      decision: "approved",
      declaration: CLEAR,
      notes: "E2E fixture: SAVE completed its assessment.",
      ...change,
    });

  it("records the decision with its declaration, on the approval they were shown", async () => {
    supabase.signInAs("admin");
    await decide();

    expect(supabase.onlyCall("assessment_decide")).toMatchObject({
      p_approved_at: APPROVED_AT,
      p_decision: "approved",
      p_declaration: { relationships: "None" },
      p_notes: "E2E fixture: SAVE completed its assessment.",
    });
    expect(supabase.writes).toEqual([]);
  });

  it("records no decision without a declaration, notes, or a completed assessment", async () => {
    supabase.signInAs("admin");

    await expect(decide({ declaration: null })).rejects.toThrow(/declar/i);
    await expect(decide({ notes: "  " })).rejects.toThrow(/notes/);
    await expect(decide({ decision: "78" })).rejects.toThrow();
    await expect(decide({ decision: "declined" })).rejects.toThrow(
      /takes two people/,
    );
    expect(supabase.calls).toEqual([]);
  });

  it("sends no approval they were not shown", async () => {
    supabase.signInAs("admin");

    for (const approvedAt of [undefined, null, "", "yes", 1]) {
      supabase.calls = [];
      await decide({ approvedAt });
      expect(
        supabase.onlyCall("assessment_decide").p_approved_at,
        String(approvedAt),
      ).toBeNull();
    }
  });

  it("records an exception to in-person time, in place of the one they saw", async () => {
    supabase.signInAs("admin");
    await setRelationalDiligenceException(APP, {
      exception: REASON,
      expected: "E2E fixture: an earlier one.",
      reason: REASON,
    });

    expect(
      supabase.onlyCall("assessment_set_relational_exception"),
    ).toMatchObject({
      p_exception: REASON,
      p_expected: "E2E fixture: an earlier one.",
      p_reason: REASON,
    });
  });

  it("is refused to a reviewer", async () => {
    supabase.signInAs("reviewer");

    await expect(decide()).rejects.toThrow(/administrator/);
    await expect(
      setRelationalDiligenceException(APP, {
        exception: REASON,
        expected: null,
        reason: REASON,
      }),
    ).rejects.toThrow(/administrator/);
    expect(supabase.calls).toEqual([]);
    expect(supabase.writes).toEqual([]);
  });
});

describe("opening a ministry's document", () => {
  const open = (applicationId = APP) =>
    openDocument({ applicationId, documentId: "doc-1" });

  it("is recorded, then gives a link", async () => {
    supabase.signInAs("reviewer");

    expect(await open()).toBe("https://files.example.test/org-1/e2e-audit.pdf");
    expect(supabase.onlyCall("staff_record_access")).toMatchObject({
      p_action: "document_opened",
      p_details: { file_name: "e2e-audit.pdf" },
    });
  });

  it("gives no link when it cannot be recorded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    supabase.signInAs("reviewer");
    supabase.replies = [{ error: { code: "XX000", message: "E2E: down" } }];

    await expect(open()).rejects.toMatchObject({ status: 500 });
    expect(supabase.links).toEqual([]);
  });

  it("gives nothing to someone who declared a conflict", async () => {
    const { id } = supabase.signInAs("admin");
    supabase.tables.assessment_declarations = [
      {
        application_id: APP,
        declarant_id: id,
        has_disqualifying_conflict: true,
      },
    ];

    await expect(open()).rejects.toThrow(DECLARED_CONFLICT_MESSAGE);
    expect(supabase.calls).toEqual([]);
    expect(supabase.links).toEqual([]);
  });

  it("finds no document of another application", async () => {
    supabase.signInAs("reviewer");

    await expect(open("app-2")).rejects.toMatchObject({ status: 404 });
    expect(supabase.calls).toEqual([]);
    expect(supabase.links).toEqual([]);
  });
});

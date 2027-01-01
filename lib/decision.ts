import "server-only";

import { ForbiddenError } from "@/lib/access-error";
import { changeAssessment } from "@/lib/assessment-change";
import { toActorIdentity } from "@/lib/attribution";
import { toShownApproval } from "@/lib/brief-review";
import { takeDeclaration } from "@/lib/declarations";
import { assertCompletedAssessment } from "@/lib/decision-shared";
import { requireReviewerMutationAccess } from "@/lib/review";
import { createAdminClient } from "@/lib/supabase/admin";

export * from "@/lib/decision-shared";

/**
 * SAVE's formal assessment decision.
 *
 * This is the judgement SAVE puts its name to, and it is deliberately its own
 * action. It is not the score, which measures only what a rubric can measure;
 * it is not the first reviewer's proposed recommendation on the brief; and it
 * is not `applications.status`, which tracks where the work has got to.
 *
 * It records a completed assessment, at whichever level the Brief gives.
 * Declining an application is a different act, by two people (lib/decline.ts).
 *
 * `decision_notes` is written for the ministry to read. Internal reasoning
 * belongs in a reviewer note, not here.
 *
 * It waits for the second reviewer's approval of the Brief as it stands, and
 * closes evidence collection (decision M-11).
 */
export async function recordSaveDecision(params: {
  applicationId: string;
  /** The approval of the Brief the administrator was shown. */
  approvedAt?: unknown;
  declaration?: unknown;
  decision: unknown;
  notes: unknown;
}) {
  const { profile, user } = await requireReviewerMutationAccess();

  // A decision is SAVE's own judgement, so only an administrator records it.
  if (profile?.role !== "admin") {
    throw new ForbiddenError(
      "Only a SAVE administrator can record a formal assessment decision.",
    );
  }

  const decision = assertCompletedAssessment(params.decision);
  const notes = typeof params.notes === "string" ? params.notes.trim() : "";

  if (notes.length === 0) {
    throw new Error(
      "A decision needs notes the ministry can read explaining it.",
    );
  }

  const admin = createAdminClient();

  // The assessment lead declares any conflict of interest before recording
  // SAVE's decision, every time.
  const declaration = await takeDeclaration({
    admin,
    applicationId: params.applicationId,
    declaration: params.declaration,
    profile,
    required: true,
    role: "assessment_lead",
    stage: "formal_decision",
    user,
  });

  await changeAssessment(admin, params.applicationId, () => ({
    call: (plan) =>
      admin.rpc("assessment_decide", {
        p_actor: toActorIdentity(user, profile),
        p_application_id: params.applicationId,
        p_approved_at: toShownApproval(params.approvedAt),
        p_decision: decision,
        p_declaration: declaration,
        p_notes: notes,
        p_plan: plan,
      }),
  }));
}

/**
 * Reopens document uploads after a decision, or closes them again (decision
 * M-11). Reopening withdraws the approval and unpublishes the Brief: what SAVE
 * stands behind is under review again. The earlier decision, the version it
 * rested on and every document stay exactly as they were.
 */
export async function setEvidenceCollection(params: {
  applicationId: string;
  open: boolean;
  reason: unknown;
}) {
  const { profile, user } = await requireReviewerMutationAccess();
  const admin = createAdminClient();

  await changeAssessment(admin, params.applicationId, () => ({
    call: (plan) =>
      admin.rpc("evidence_collection_set", {
        p_actor: toActorIdentity(user, profile),
        p_application_id: params.applicationId,
        p_open: params.open,
        p_plan: plan,
        p_reason: typeof params.reason === "string" ? params.reason : "",
      }),
  }));
}

/**
 * Reports a material change (decision M-5): something SAVE has learned may
 * change its assessment. The approval is withdrawn and the Brief comes down at
 * once; the assessment is open again until a second reviewer approves what the
 * record then says.
 */
export async function reportMaterialChange(params: {
  applicationId: string;
  reason: unknown;
}) {
  const { profile, user } = await requireReviewerMutationAccess();
  const admin = createAdminClient();

  await changeAssessment(admin, params.applicationId, () => ({
    call: (plan) =>
      admin.rpc("assessment_report_material_change", {
        p_actor: toActorIdentity(user, profile),
        p_application_id: params.applicationId,
        p_plan: plan,
        p_reason: typeof params.reason === "string" ? params.reason : "",
      }),
  }));
}

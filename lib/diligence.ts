import "server-only";

import { ForbiddenError } from "@/lib/access-error";
import { changeAssessment } from "@/lib/assessment-change";
import { toActorIdentity } from "@/lib/attribution";
import { requireReviewerMutationAccess } from "@/lib/review";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  buildDiligencePayload,
  type DiligenceEngagementInput,
  type DiligenceKind,
  type DiligenceStatus,
  optionalText,
} from "@/lib/diligence-shared";
import type { Applications, DiligenceEngagement } from "@/lib/supabase/types";

/**
 * Time With Leadership — SAVE's relational diligence record.
 *
 * SAVE's judgement is not only documentary: sitting with a leadership team,
 * sharing a meal, visiting the work. This module records those engagements and
 * answers the one question decision B4 depends on — has SAVE actually spent
 * in-person time with this ministry's leadership?
 *
 * Internal by default. Nothing here reaches a ministry or a donor except
 * through a deliberately crafted excerpt on a published brief.
 */

export * from "@/lib/diligence-shared";

/**
 * Engagement kinds that constitute being physically present with the
 * leadership. Founder decision B4 makes this the gate for Strongly Recommended;
 * a video call is real diligence but it is not in-person.
 */
const IN_PERSON_KINDS = new Set<DiligenceKind>(["onsite_visit", "shared_meal"]);

/** An engagement only counts once it has actually happened. */
const COMPLETED_STATUSES = new Set<DiligenceStatus>([
  "completed",
  "written_up",
]);

export type RelationalDiligenceStatus = {
  /** A documented SAVE-admin exception, if one was recorded. Never silent. */
  exception: string | null;
  /** In-person engagements that have actually taken place. */
  inPersonCompleted: DiligenceEngagement[];
  /** True when in-person diligence has happened, or a documented exception stands. */
  met: boolean;
  /** True only when real in-person time has happened (ignores any exception). */
  satisfiedByEngagement: boolean;
  /** Everything recorded, in-person or not. */
  total: number;
};

export async function getDiligenceEngagements(applicationId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("diligence_engagements")
    .select("*")
    .eq("application_id", applicationId)
    .order("occurred_on", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });

  return (data ?? []) as DiligenceEngagement[];
}

/**
 * Whether the relational-diligence requirement for Strongly Recommended is
 * satisfied, and on what basis. An exception is recorded on the application by
 * a SAVE admin and is always surfaced alongside the recommendation — decision B4 is
 * explicit that an exception is never silent.
 */
export function getRelationalDiligenceStatus(
  engagements: DiligenceEngagement[],
  application: Pick<Applications, "relational_diligence_exception">,
): RelationalDiligenceStatus {
  const inPersonCompleted = engagements.filter(
    (engagement) =>
      IN_PERSON_KINDS.has(engagement.kind as DiligenceKind) &&
      COMPLETED_STATUSES.has(engagement.status as DiligenceStatus),
  );
  const exception = optionalText(application.relational_diligence_exception);
  const satisfiedByEngagement = inPersonCompleted.length > 0;

  return {
    exception,
    inPersonCompleted,
    met: satisfiedByEngagement || exception !== null,
    satisfiedByEngagement,
    total: engagements.length,
  };
}

/**
 * Records an engagement, or updates one. Changing what a completed engagement
 * found, its account included, withdraws a standing approval: time with
 * leadership informs the recommendation. Its date, place, people, follow-ups
 * and private notes do not.
 */
export async function saveDiligenceEngagement(
  applicationId: string,
  /** Null records a new engagement. */
  engagementId: string | null,
  input: DiligenceEngagementInput,
) {
  const { profile, user } = await requireReviewerMutationAccess();
  const fields = buildDiligencePayload(input);
  const admin = createAdminClient();

  await changeAssessment(admin, applicationId, () => ({
    call: (plan) =>
      admin.rpc("assessment_save_engagement", {
        p_actor: toActorIdentity(user, profile),
        p_application_id: applicationId,
        p_engagement_id: engagementId,
        p_fields: fields,
        p_plan: plan,
      }),
  }));
}

/**
 * Records, or clears, an administrator's documented exception to in-person
 * time (decision B4). Administrators only: a reviewer cannot waive the
 * relational standard for their own assessment.
 */
export async function setRelationalDiligenceException(
  applicationId: string,
  change: {
    /** Null clears it. */
    exception: string | null;
    /** The exception the administrator was looking at, or null for none. */
    expected: string | null;
    /** Why it is cleared. */
    reason: string | null;
  },
) {
  const { profile, user } = await requireReviewerMutationAccess();

  if (profile?.role !== "admin") {
    throw new ForbiddenError(
      "Only a SAVE administrator can record an exception to in-person diligence.",
    );
  }

  const admin = createAdminClient();

  await changeAssessment(admin, applicationId, () => ({
    call: (plan) =>
      admin.rpc("assessment_set_relational_exception", {
        p_actor: toActorIdentity(user, profile),
        p_application_id: applicationId,
        p_exception: optionalText(change.exception),
        p_expected: optionalText(change.expected),
        p_plan: plan,
        p_reason: change.reason,
      }),
  }));
}

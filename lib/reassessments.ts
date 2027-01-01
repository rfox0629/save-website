import "server-only";

import { getConflictedApplications } from "@/lib/declarations";
import { requireReviewerPageAccess } from "@/lib/review";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStandingValidity, type AssessmentValidity } from "@/lib/validity";

/**
 * Every assessment SAVE has published, and what it needs next (founder decision
 * M-5). A ministry not published yet is still in its first assessment, so it is
 * in the queue and not here.
 */
export type ReassessmentState = "current" | "due" | "overdue" | "withdrawn";

export type Reassessment = {
  applicationId: string;
  organizationName: string;
  state: ReassessmentState;
  validity: AssessmentValidity | null;
  /** Why donors no longer see it, when staff or a change took it down. */
  withdrawal: { at: string; reason: string | null } | null;
};

const ORDER: ReassessmentState[] = ["overdue", "due", "withdrawn", "current"];

export function getReassessmentState(
  published: boolean,
  validity: Pick<AssessmentValidity, "status"> | null,
): ReassessmentState {
  if (validity?.status === "expired") return "overdue";
  if (!published || !validity) return "withdrawn";
  return validity.status === "review_due" ? "due" : "current";
}

export async function getReassessments(): Promise<Reassessment[]> {
  const { user } = await requireReviewerPageAccess();
  const admin = createAdminClient();
  const conflicts = await getConflictedApplications(admin, user.id);

  const { data, error } = await admin
    .from("donor_briefs")
    .select(
      `application_id, published,
       application:applications!inner(decision_date, evidence_reopened_at,
         organization:organizations!inner(legal_name)),
       events:brief_approval_events(event, reason, created_at)`,
    )
    .order("created_at", {
      ascending: false,
      referencedTable: "brief_approval_events",
    });

  if (error) {
    throw new Error("The list of assessments could not be read.");
  }

  const rows = data as unknown as Array<{
    application: {
      decision_date: string | null;
      evidence_reopened_at: string | null;
      organization: { legal_name: string };
    };
    application_id: string;
    events: Array<{ created_at: string; event: string; reason: string | null }>;
    published: boolean;
  }>;

  return rows
    .filter((row) => row.events.some(({ event }) => event === "published"))
    .map((row): Reassessment => {
      const validity = getStandingValidity(row.application);
      const taken = row.published
        ? undefined
        : row.events.find(
            ({ event }) => event === "withdrawn" || event === "unpublished",
          );

      return {
        applicationId: row.application_id,
        organizationName: row.application.organization.legal_name,
        state: getReassessmentState(row.published, validity),
        validity,
        withdrawal: taken
          ? {
              at: taken.created_at,
              // Staff wrote it about an assessment closed to this person.
              reason: conflicts.has(row.application_id) ? null : taken.reason,
            }
          : null,
      };
    })
    .sort(
      (left, right) =>
        ORDER.indexOf(left.state) - ORDER.indexOf(right.state) ||
        (left.validity?.nextReviewOn ?? "").localeCompare(
          right.validity?.nextReviewOn ?? "",
        ) ||
        left.organizationName.localeCompare(right.organizationName),
    );
}

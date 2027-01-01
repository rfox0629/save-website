import "server-only";

import { getExternalCheckLabel, getStatusLabel } from "@/lib/review";
import {
  DILIGENCE_KIND_LABELS,
  type DiligenceKind,
} from "@/lib/diligence-shared";
import { createAdminClient } from "@/lib/supabase/admin";
import type { StaffAuditEvent } from "@/lib/supabase/types";

/**
 * What happened to an assessment, who did it and why, newest first.
 *
 * The database writes every entry together with the change it describes and
 * refuses to change or remove one (staff_audit_events, inquiry_events,
 * brief_approval_events, brief_versions, assessment_declarations). This only
 * puts them in one list, in words.
 */

export type HistoryEntry = {
  at: string;
  by: string;
  detail: string | null;
  id: string;
  reason: string | null;
  what: string;
};

type Details = Record<string, unknown>;

const LIMIT = 200;

export const HISTORY_TITLE: Record<string, string> = {
  decision_recorded: "Formal decision recorded",
  decline_proposed: "Proposed: decline the application",
  decline_sent_back: "Proposed decline sent back",
  decline_withdrawn: "Proposed decline withdrawn",
  document_opened: "Document opened",
  document_review_cleared: "Document marked unreviewed",
  document_reviewed: "Document marked reviewed",
  engagement_added: "Time with leadership recorded",
  engagement_updated: "Time with leadership updated",
  evaluation_recorded: "Evaluation recorded",
  evidence_closed: "Evidence collection closed",
  evidence_reopened: "Evidence collection reopened",
  external_check_saved: "External check changed",
  material_change_reported: "Material change reported",
  preview_link_created: "Preview link created",
  preview_link_revoked: "Preview link revoked",
  relational_exception_cleared: "In-person exception cleared",
  relational_exception_set: "In-person exception recorded",
  reviewer_assigned: "Reviewer assigned",
  risk_flag_resolved: "Risk flag resolved",
  score_overridden: "Score overridden",
  staff_confidentiality_acknowledged: "Confidentiality rules accepted",
  staff_deactivated: "Account deactivated",
  staff_invited: "Invited to SAVE",
  staff_mfa_enrolled: "Authenticator added",
  staff_mfa_removed: "Authenticator removed",
  staff_mfa_reset: "Authenticators reset",
  staff_mfa_reset_requested: "Authenticator reset requested",
  staff_reactivated: "Account reactivated",
  staff_role_changed: "Role changed",
  status_changed: "Stage changed",
  voice_alignment_responses_viewed: "Board members' answers opened",
  voice_alignment_status_confirmed: "Voice Alignment status confirmed",
};

const INQUIRY_TITLE = {
  approved: "Inquiry approved",
  more_info_requested: "More information requested",
  rejected: "Inquiry declined",
  submitted: "Inquiry submitted",
} as const;

const BRIEF_TITLE = {
  approved: "Brief approved",
  changes_requested: "Brief sent back",
  published: "Brief published",
  unpublished: "Brief unpublished",
  withdrawn: "Brief approval withdrawn",
} as const;

const ROLE_TITLE: Record<string, string> = {
  assessment_lead: "assessment lead",
  brief_author: "Brief author",
  second_reviewer: "second reviewer",
  staff_member: "SAVE staff",
};

function label(value: unknown) {
  return typeof value === "string" && value ? getStatusLabel(value) : "none";
}

function change(from: unknown, to: unknown) {
  return from === null || from === undefined
    ? label(to)
    : `${label(from)} → ${label(to)}`;
}

/** The facts of an entry, in one line. Null when the title says it all. */
function describe(event: StaffAuditEvent): string | null {
  const details = (event.details ?? {}) as Details;

  switch (event.action) {
    case "status_changed":
      return change(details.from, details.to);
    case "staff_role_changed":
      return `${event.subject_label}: ${change(details.from, details.to)}`;
    case "staff_invited":
      return `${event.subject_label}, as ${label(details.role)}`;
    case "decision_recorded": {
      const proposer = details.proposed_by as
        | { email?: string | null; name?: string | null }
        | undefined;

      if (proposer) {
        return `${label(details.decision)}. Proposed by ${proposer.name ?? proposer.email ?? "a SAVE reviewer"}`;
      }

      return `${label(details.decision)}, on Brief version ${details.brief_version}${
        details.brief_taken_down ? ". The published Brief was taken down" : ""
      }`;
    }
    case "score_overridden":
      return `${label(details.category)}: ${details.from} → ${details.to}. Total: ${details.total_from} → ${details.total_to} (${details.indicated_to})`;
    case "evaluation_recorded": {
      const incomplete = Array.isArray(details.incomplete)
        ? details.incomplete.map((source) =>
            getExternalCheckLabel(String(source)),
          )
        : [];

      return [
        `Total: ${details.total_from === null ? "" : `${details.total_from} → `}${details.total_to}`,
        details.hard_stop ? "Hard stop" : null,
        incomplete.length > 0
          ? `Did not finish, earlier result kept: ${incomplete.join(", ")}`
          : null,
      ]
        .filter(Boolean)
        .join(". ");
    }
    case "external_check_saved":
      return `${getExternalCheckLabel(String(details.source))}: ${change(details.from, details.to)}`;
    case "risk_flag_resolved":
      return `${details.flag_code} (${label(details.severity)})`;
    case "document_opened":
    case "document_reviewed":
    case "document_review_cleared":
      return typeof details.file_name === "string" ? details.file_name : null;
    case "engagement_added":
    case "engagement_updated":
      return `${DILIGENCE_KIND_LABELS[details.kind as DiligenceKind] ?? label(details.kind)}: ${label(details.status_to)}`;
    case "material_change_reported":
      return details.was_published
        ? "The Brief was taken down and its approval withdrawn"
        : "The Brief's approval was withdrawn";
    case "voice_alignment_status_confirmed":
      return `${label(details.to)} (AI suggestion: ${label(details.suggested)})`;
    default:
      return event.subject_label;
  }
}

export function toHistoryEntry(event: StaffAuditEvent): HistoryEntry {
  return {
    at: event.occurred_at,
    by: event.actor_id
      ? (event.actor_name ?? event.actor_email ?? "A SAVE reviewer")
      : "SAVE's automatic evaluation",
    detail: describe(event),
    id: event.id,
    reason: event.reason,
    what: HISTORY_TITLE[event.action] ?? label(event.action),
  };
}

/** Staff only: call after the page's own access check. */
export async function getAssessmentHistory(
  applicationId: string,
): Promise<HistoryEntry[]> {
  const admin = createAdminClient();
  const [staff, inquiry, approvals, versions, declarations] = await Promise.all(
    [
      admin
        .from("staff_audit_events")
        .select("*")
        .eq("application_id", applicationId)
        .order("occurred_at", { ascending: false })
        .limit(LIMIT),
      admin
        .from("inquiry_events")
        .select(
          "id, kind, occurred_at, staff_note, ministry_message, actor_snapshot_name, actor_snapshot_email",
        )
        .eq("application_id", applicationId)
        .order("occurred_at", { ascending: false })
        .limit(LIMIT),
      admin
        .from("brief_approval_events")
        .select(
          "id, event, created_at, reason, version_id, actor_name, actor_email",
        )
        .eq("application_id", applicationId)
        .order("created_at", { ascending: false })
        .limit(LIMIT),
      admin
        .from("brief_versions")
        .select(
          "id, version, created_at, reason, created_actor_name, created_actor_email",
        )
        .eq("application_id", applicationId)
        .order("version", { ascending: false })
        .limit(LIMIT),
      admin
        .from("assessment_declarations")
        .select(
          "id, role, declared_at, has_disqualifying_conflict, declarant_name, declarant_email",
        )
        .eq("application_id", applicationId)
        .order("declared_at", { ascending: false })
        .limit(LIMIT),
    ],
  );
  const failed = [staff, inquiry, approvals, versions, declarations].find(
    (result) => result.error,
  );

  // A history with a part missing would read as if that part never happened.
  if (failed?.error) {
    throw new Error("The assessment's history could not be read.");
  }

  const versionNumber = new Map(
    (versions.data ?? []).map((version) => [version.id, version.version]),
  );
  const entries: HistoryEntry[] = [
    ...(staff.data ?? []).map(toHistoryEntry),
    ...(inquiry.data ?? []).map((event) => ({
      at: event.occurred_at,
      by:
        event.actor_snapshot_name ??
        event.actor_snapshot_email ??
        (event.kind === "submitted" ? "The ministry" : "A SAVE reviewer"),
      detail: event.ministry_message
        ? `Sent to the ministry: ${event.ministry_message}`
        : null,
      id: event.id,
      reason: event.staff_note,
      what: INQUIRY_TITLE[event.kind],
    })),
    ...(approvals.data ?? []).map((event) => ({
      at: event.created_at,
      by: event.actor_name ?? event.actor_email ?? "SAVE",
      detail:
        event.version_id && versionNumber.has(event.version_id)
          ? `Version ${versionNumber.get(event.version_id)}`
          : null,
      id: event.id,
      reason: event.reason,
      what: BRIEF_TITLE[event.event],
    })),
    ...(versions.data ?? []).map((version) => ({
      at: version.created_at,
      by: version.created_actor_name ?? version.created_actor_email ?? "SAVE",
      detail: `Version ${version.version}`,
      id: version.id,
      reason: version.reason,
      what: "Brief version saved",
    })),
    ...(declarations.data ?? []).map((declaration) => ({
      at: declaration.declared_at,
      by:
        declaration.declarant_name ??
        declaration.declarant_email ??
        "A SAVE reviewer",
      detail: `As ${ROLE_TITLE[declaration.role] ?? label(declaration.role)}`,
      id: declaration.id,
      reason: null,
      what: declaration.has_disqualifying_conflict
        ? "Conflict of interest declared"
        : "No conflict of interest declared",
    })),
  ];

  return entries
    .sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
    .slice(0, LIMIT);
}

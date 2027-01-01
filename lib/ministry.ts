import { redirect } from "next/navigation";

import {
  getAssessmentStage,
  getBriefProgress,
  getVoiceAlignmentProgress,
  type AssessmentStagePosition,
} from "@/lib/assessment-stages";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getStandingValidity,
  toBriefValidity,
  type BriefValidity,
} from "@/lib/validity";
import { getViewerContext } from "@/lib/view-mode";
import type {
  Applications,
  Organizations,
  Profile,
} from "@/lib/supabase/types";

/** A ministry's own document, as its portal shows it. */
export type MinistryDocument = {
  document_type: string;
  file_name: string;
  id: string;
  reviewed: boolean;
  signedUrl: string | null;
  statusLabel: string;
  uploaded_at: string;
};

/** What the portal shows a ministry about its own assessment. */
export type MinistryPortalContext = {
  application: Pick<
    Applications,
    | "decision_date"
    | "decision_notes"
    | "findings_shared_at"
    | "id"
    | "organization_id"
    | "status"
  > | null;
  canPreview: boolean;
  currentViewMode: "admin" | "donor" | "ministry";
  /**
   * SAVE's ministry-facing explanation for declining to take the inquiry into
   * assessment, if one was written.
   */
  latestInquiryDecline: {
    message: string | null;
    occurredAt: string;
  } | null;
  /**
   * SAVE's most recent request for more information, if one is outstanding.
   * Only the ministry-facing columns are ever read — the internal staff note
   * on the same record is never loaded here.
   */
  latestInquiryRequest: {
    message: string | null;
    occurredAt: string;
  } | null;
  /**
   * The ministry's inquiry, if it has started one: null until the first save,
   * then `submittedAt` stays null until it is submitted.
   */
  inquiry: { submittedAt: string | null } | null;
  documents: MinistryDocument[];
  organization: Pick<Organizations, "id" | "legal_name">;
  /** Null once the assessment is out of date: donors no longer see it (M-5). */
  publishedBrief: { slug: string; validity: BriefValidity } | null;
  /** Where the application stands in the five stages (M-9). */
  stage: AssessmentStagePosition;
  realRole: Profile["role"] | null;
  /** SAVE has decided, and no reviewer has reopened evidence collection (M-11). */
  uploadsClosed: boolean;
  userId: string;
};

export async function requireMinistryContext(): Promise<MinistryPortalContext> {
  const viewer = await getViewerContext();

  if (!viewer.userId) {
    redirect("/login");
  }

  // Authenticated but no profile/role yet — hold them, don't bounce to a role
  // area (which would send them back to /login).
  if (!viewer.realRole) {
    redirect("/access-pending");
  }

  // Only a ministry's own account opens its portal. Staff have no preview of
  // it: the sample ministry that preview showed has been removed.
  if (viewer.realRole !== "ministry" || !viewer.organizationId) {
    redirect("/dashboard");
  }

  const admin = createAdminClient();
  const [{ data: organization }, { data: application }] = await Promise.all([
    admin
      .from("organizations")
      .select("id, legal_name")
      .eq("id", viewer.organizationId)
      .maybeSingle(),
    admin
      .from("applications")
      .select(
        "id, organization_id, status, decision, decision_date, decision_notes, evidence_reopened_at, findings_shared_at",
      )
      .eq("organization_id", viewer.organizationId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (!organization) {
    redirect("/dashboard");
  }

  if (!application) {
    return {
      application: null,
      canPreview: viewer.canPreview,
      currentViewMode: viewer.currentViewMode,
      documents: [],
      inquiry: null,
      latestInquiryDecline: null,
      latestInquiryRequest: null,
      organization,
      publishedBrief: null,
      realRole: viewer.realRole,
      stage: getAssessmentStage({ status: null }),
      uploadsClosed: false,
      userId: viewer.userId,
    };
  }

  // Ministry-facing columns only: `staff_note` is deliberately not selected, so
  // internal reviewer reasoning cannot reach a ministry through this path.
  const [
    { data: inquiryRequest },
    { data: inquiryDecline },
    { data: inquiryResponse },
    { data: voiceAlignment },
    { data: brief },
    { data: documents },
  ] = await Promise.all([
    admin
      .from("inquiry_events")
      .select("ministry_message, occurred_at")
      .eq("application_id", application.id)
      .eq("kind", "more_info_requested")
      .order("occurred_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("inquiry_events")
      .select("ministry_message, occurred_at")
      .eq("application_id", application.id)
      .eq("kind", "rejected")
      .order("occurred_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("inquiry_responses")
      .select("submitted_at")
      .eq("application_id", application.id)
      .maybeSingle(),
    // Progress facts only, for the stage indicator: nothing of the Voice
    // Alignment synthesis or the Brief's wording is read here.
    admin
      .from("voice_alignment_summaries")
      .select("confirmed_status")
      .eq("application_id", application.id)
      .maybeSingle(),
    admin
      .from("donor_briefs")
      .select("approved_by, published, slug")
      .eq("application_id", application.id)
      .maybeSingle(),
    admin
      .from("documents")
      .select(
        "id, document_type, file_name, reviewed, storage_path, uploaded_at",
      )
      .eq("application_id", application.id)
      .order("uploaded_at", { ascending: false }),
  ]);
  const {
    decision,
    decision_date: decisionDate,
    evidence_reopened_at: reopenedAt,
    ...rest
  } = application;
  const shown = { ...rest, decision_date: decisionDate };
  const validity = toBriefValidity(getStandingValidity(application));

  return {
    application: shown,
    canPreview: viewer.canPreview,
    currentViewMode: viewer.currentViewMode,
    documents: await Promise.all(
      (documents ?? []).map(async ({ storage_path: path, ...document }) => {
        const { data: link } = await admin.storage
          .from("ministry-documents")
          .createSignedUrl(path, 60 * 30);

        return {
          ...document,
          signedUrl: link?.signedUrl ?? null,
          statusLabel: document.reviewed ? "Reviewed" : "Pending Review",
        };
      }),
    ),
    inquiry: inquiryResponse
      ? { submittedAt: inquiryResponse.submitted_at }
      : null,
    latestInquiryDecline: inquiryDecline
      ? {
          message: inquiryDecline.ministry_message,
          occurredAt: inquiryDecline.occurred_at,
        }
      : null,
    latestInquiryRequest: inquiryRequest
      ? {
          message: inquiryRequest.ministry_message,
          occurredAt: inquiryRequest.occurred_at,
        }
      : null,
    organization,
    publishedBrief:
      brief?.published && brief.slug && validity && decision === "approved"
        ? { slug: brief.slug, validity }
        : null,
    realRole: viewer.realRole,
    stage: getAssessmentStage({
      brief: getBriefProgress(brief, decisionDate),
      status: application.status,
      voiceAlignment: getVoiceAlignmentProgress(
        voiceAlignment?.confirmed_status,
      ),
    }),
    uploadsClosed: decision !== null && reopenedAt === null,
    userId: viewer.userId,
  };
}

/**
 * Whether the ministry has yet to submit its inquiry. A new account's
 * application starts at `inquiry_submitted` before any inquiry exists, so the
 * status alone cannot say; the inquiry's own submission time does.
 */
export function isInquiryUnsubmitted(
  status: string | null,
  inquiry: { submittedAt: string | null } | null,
) {
  const normalized = status ?? "inquiry_submitted";

  return (
    (normalized === "draft" || normalized === "inquiry_submitted") &&
    !inquiry?.submittedAt
  );
}

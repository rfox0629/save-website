import { redirect } from "next/navigation";

import { createAdminClient } from "@/lib/supabase/admin";
import { getViewerContext } from "@/lib/view-mode";
import type {
  Applications,
  Document,
  DonorBrief,
  Organizations,
  Profile,
} from "@/lib/supabase/types";

export type MinistryPortalContext = {
  application: Applications | null;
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
  documents: Array<
    Document & {
      signedUrl: string | null;
      statusLabel: string;
    }
  >;
  organization: Organizations;
  publishedBrief: DonorBrief | null;
  realRole: Profile["role"] | null;
  userId: string;
};

export const PREVIEW_ORGANIZATION_ID = "11111111-1111-4111-8111-111111111111";
export const PREVIEW_APPLICATION_ID = "22222222-2222-4222-8222-222222222222";

export async function requireMinistryContext(): Promise<MinistryPortalContext> {
  const viewer = await getViewerContext();

  if (!viewer.userId) {
    redirect("/login");
  }

  const isPreviewMinistry =
    viewer.canPreview && viewer.currentViewMode === "ministry";

  // Authenticated but no profile/role yet — hold them, don't bounce to a role
  // area (which would send them back to /login).
  if (!isPreviewMinistry && !viewer.realRole) {
    redirect("/access-pending");
  }

  if (
    !isPreviewMinistry &&
    (viewer.realRole !== "ministry" || !viewer.organizationId)
  ) {
    redirect("/dashboard");
  }

  const admin = createAdminClient();
  const [
    { data: organization },
    { data: application },
    { data: publishedBrief },
  ] = await Promise.all([
    admin
      .from("organizations")
      .select("*")
      .eq(
        "id",
        isPreviewMinistry ? PREVIEW_ORGANIZATION_ID : viewer.organizationId!,
      )
      .maybeSingle(),
    isPreviewMinistry
      ? admin
          .from("applications")
          .select("*")
          .eq("id", PREVIEW_APPLICATION_ID)
          .maybeSingle()
      : admin
          .from("applications")
          .select("*")
          .eq("organization_id", viewer.organizationId!)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
    admin
      .from("donor_briefs")
      .select("*")
      .eq("published", true)
      .order("generated_at", { ascending: false }),
  ]);

  const resolvedOrganization = organization as Organizations | null;

  if (!resolvedOrganization) {
    redirect("/dashboard");
  }

  const resolvedApplication = application as Applications | null;
  const resolvedPublishedBriefs = (publishedBrief ?? []) as DonorBrief[];
  const briefForApplication = resolvedApplication
    ? (resolvedPublishedBriefs.find(
        (brief) => brief.application_id === resolvedApplication.id,
      ) ?? null)
    : null;

  if (!resolvedApplication) {
    return {
      application: null,
      canPreview: viewer.canPreview,
      currentViewMode: viewer.currentViewMode,
      documents: [],
      inquiry: null,
      latestInquiryDecline: null,
      latestInquiryRequest: null,
      organization: resolvedOrganization,
      publishedBrief: null,
      realRole: viewer.realRole,
      userId: viewer.userId,
    };
  }

  // Ministry-facing columns only: `staff_note` is deliberately not selected, so
  // internal reviewer reasoning cannot reach a ministry through this path.
  const [
    { data: inquiryRequest },
    { data: inquiryDecline },
    { data: inquiryResponse },
  ] = await Promise.all([
    admin
      .from("inquiry_events")
      .select("ministry_message, occurred_at")
      .eq("application_id", resolvedApplication.id)
      .eq("kind", "more_info_requested")
      .order("occurred_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("inquiry_events")
      .select("ministry_message, occurred_at")
      .eq("application_id", resolvedApplication.id)
      .eq("kind", "rejected")
      .order("occurred_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("inquiry_responses")
      .select("submitted_at")
      .eq("application_id", resolvedApplication.id)
      .maybeSingle(),
  ]);

  type MinistryFacingEvent = {
    ministry_message: string | null;
    occurred_at: string;
  } | null;
  const resolvedInquiryRequest = inquiryRequest as MinistryFacingEvent;
  const resolvedInquiryDecline = inquiryDecline as MinistryFacingEvent;

  const { data: documents } = await admin
    .from("documents")
    .select("*")
    .eq("application_id", resolvedApplication.id)
    .order("uploaded_at", { ascending: false });
  const resolvedDocuments = (documents ?? []) as Document[];

  const signedDocuments = await Promise.all(
    resolvedDocuments.map(async (document) => {
      const { data } = await admin.storage
        .from("ministry-documents")
        .createSignedUrl(document.storage_path, 60 * 30);

      return {
        ...document,
        signedUrl: data?.signedUrl ?? null,
        statusLabel: document.reviewed ? "Reviewed" : "Pending Review",
      };
    }),
  );

  return {
    application: resolvedApplication,
    canPreview: viewer.canPreview,
    currentViewMode: viewer.currentViewMode,
    documents: signedDocuments,
    inquiry: inquiryResponse
      ? {
          submittedAt: (inquiryResponse as { submitted_at: string | null })
            .submitted_at,
        }
      : null,
    latestInquiryDecline: resolvedInquiryDecline
      ? {
          message: resolvedInquiryDecline.ministry_message,
          occurredAt: resolvedInquiryDecline.occurred_at,
        }
      : null,
    latestInquiryRequest: resolvedInquiryRequest
      ? {
          message: resolvedInquiryRequest.ministry_message,
          occurredAt: resolvedInquiryRequest.occurred_at,
        }
      : null,
    organization: resolvedOrganization,
    publishedBrief: briefForApplication,
    realRole: viewer.realRole,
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

export function getPortalTimelineStatus(status: string | null) {
  const normalized = status ?? "inquiry_submitted";

  if (normalized === "inquiry_submitted") {
    return 1;
  }

  // Answering a request for information is still the inquiry stage: a ministry
  // asked for more never sees its progress move backwards.
  if (normalized === "more_info_requested") {
    return 1;
  }

  if (normalized === "inquiry_reviewed" || normalized === "inquiry_rejected") {
    return 2;
  }

  if (normalized === "inquiry_approved") {
    return 3;
  }

  if (normalized === "vetting_submitted") {
    return 4;
  }

  if (normalized === "under_review") {
    return 5;
  }

  if (
    normalized === "approved" ||
    normalized === "declined" ||
    normalized === "hard_stop" ||
    normalized === "decided"
  ) {
    return 6;
  }

  return 1;
}

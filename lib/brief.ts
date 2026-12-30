import { redirect } from "next/navigation";

import {
  AssessmentChangeError,
  buildLiveBrief,
  readBriefInputs,
  toAssessmentChangeError,
  type LiveBrief,
} from "@/lib/assessment-change";
import {
  toBriefDocumentContext,
  type BriefWording,
} from "@/lib/brief-document-inputs";
import type { BriefApprovalBasis } from "@/lib/brief-review";
import {
  getApprovedBriefDocument,
  getBriefHistory,
  type BriefHistory,
} from "@/lib/brief-versions";
import type {
  BriefDocumentContext,
  DonorBriefDocument,
} from "@/lib/donor-brief-view";
import { requireReviewerPageAccess } from "@/lib/review";
import { getRequestBaseUrl } from "@/lib/site-url";
import { parseVoiceAlignmentInsight } from "@/lib/voice-alignment";
import { createAdminClient } from "@/lib/supabase/admin";
import type { BriefVersion, DonorBrief } from "@/lib/supabase/types";

export type BriefEditorData = {
  /** When the second reviewer approved this brief, if one has. */
  approvedAt: string | null;
  approvedBy: string | null;
  /** The hash of the approved version, if there is one. */
  approvedHash: string | null;
  /** The score and record an approval would rest on, as they stand now. */
  basis: BriefApprovalBasis;
  brief: DonorBrief | null;
  /** Everything around the author's words, for the editor's live preview. */
  context: BriefDocumentContext;
  /** The signed-in person has a clear Brief-author declaration on record. */
  hasAuthorDeclaration: boolean;
  history: BriefHistory | null;
  /** True when the signed-in reviewer wrote this brief, so cannot approve it. */
  isAuthor: boolean;
  /** The Brief as it stands, built exactly as donors would read it. */
  live: LiveBrief | null;
  organizationName: string;
  publicUrl: string | null;
  /**
   * The AI Voice Alignment synthesis's insight, offered to the author as a
   * starting point. Staff only; never part of the donor document.
   */
  voiceAlignmentDraft: string | null;
  /** The author's words exactly as stored: what an edit starts from. */
  wording: BriefWording | null;
};

/** The record a Brief is built from. No such application: back to the queue. */
async function readInputsOrLeave(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
) {
  try {
    return await readBriefInputs(admin, applicationId);
  } catch (error) {
    if (error instanceof AssessmentChangeError && error.status === 404) {
      redirect("/dashboard");
    }

    throw error;
  }
}

export async function getBriefEditorData(
  applicationId: string,
): Promise<BriefEditorData> {
  const { user } = await requireReviewerPageAccess();
  const admin = createAdminClient();
  const inputs = await readInputsOrLeave(admin, applicationId);
  const [
    { data: brief },
    { data: basis, error: basisError },
    { data: voiceAlignment },
    { count: authorDeclarations },
  ] = await Promise.all([
    admin
      .from("donor_briefs")
      .select("*")
      .eq("application_id", applicationId)
      .maybeSingle(),
    admin.rpc("brief_approval_basis", { p_application_id: applicationId }),
    admin
      .from("voice_alignment_summaries")
      .select("status, summary")
      .eq("application_id", applicationId)
      .maybeSingle(),
    admin
      .from("assessment_declarations")
      .select("id", { count: "exact", head: true })
      .eq("application_id", applicationId)
      .eq("declarant_id", user.id)
      .eq("role", "brief_author")
      .eq("has_disqualifying_conflict", false),
  ]);

  if (basisError) {
    throw toAssessmentChangeError(basisError);
  }

  const history = brief ? await getBriefHistory(admin, brief.id) : null;
  const insight =
    voiceAlignment && voiceAlignment.status !== "insufficient_data"
      ? parseVoiceAlignmentInsight(voiceAlignment.summary)
      : null;

  return {
    approvedAt: brief?.approved_at ?? null,
    approvedBy: brief?.approved_by
      ? (brief.approved_actor_name ?? brief.approved_actor_email)
      : null,
    approvedHash:
      history?.versions.find(
        (version) => version.id === brief?.approved_version_id,
      )?.hash ?? null,
    basis: basis as unknown as BriefApprovalBasis,
    brief,
    context: toBriefDocumentContext(inputs),
    hasAuthorDeclaration: (authorDeclarations ?? 0) > 0,
    history,
    isAuthor: brief?.generated_by === user.id,
    live: buildLiveBrief(inputs),
    organizationName: inputs.organization.name,
    publicUrl:
      brief?.published && brief.slug
        ? `${getRequestBaseUrl()}/donors/${brief.slug}`
        : null,
    voiceAlignmentDraft: insight?.alignment_insight?.trim() || null,
    wording: inputs.brief,
  };
}

export type PublishedBrief = {
  document: DonorBriefDocument;
  id: string;
  slug: string;
  version: BriefVersion;
};

/**
 * A published Brief as donors read it: the approved version's snapshot and
 * nothing else (decisions F-4 and F-7). Null unless the Brief is published,
 * approved by a second reviewer and names an intact approved version.
 */
export async function getPublishedBriefBySlug(
  slug: string,
): Promise<PublishedBrief | null> {
  const admin = createAdminClient();
  const { data: brief } = await admin
    .from("donor_briefs")
    .select("id, slug, published, approved_by, approved_version_id")
    .eq("slug", slug)
    .eq("published", true)
    // B3: the public brief page is donor-facing, so it carries the same
    // second-reviewer gate as the donor library.
    .not("approved_by", "is", null)
    .not("approved_version_id", "is", null)
    .maybeSingle();
  const resolvedBrief = brief as Pick<
    DonorBrief,
    "approved_by" | "approved_version_id" | "id" | "published" | "slug"
  > | null;

  if (!resolvedBrief?.slug) {
    return null;
  }

  const approved = await getApprovedBriefDocument(admin, resolvedBrief);

  if (!approved) {
    return null;
  }

  return {
    document: approved.document,
    id: resolvedBrief.id,
    slug: resolvedBrief.slug,
    version: approved.version,
  };
}

export type BriefExportData = {
  document: DonorBriefDocument;
  /** True only when this exact document is the approved version. */
  isApproved: boolean;
};

/**
 * The staff export: the Brief as it stands now. It is marked as a draft on
 * every page unless it is exactly the version a second reviewer approved.
 */
export async function getBriefExportData(
  applicationId: string,
): Promise<BriefExportData> {
  await requireReviewerPageAccess();

  const admin = createAdminClient();
  const live = buildLiveBrief(await readInputsOrLeave(admin, applicationId));

  if (!live) {
    redirect(`/applications/${applicationId}/brief`);
  }

  const { data: brief } = await admin
    .from("donor_briefs")
    .select("approved_by, approved_version_id")
    .eq("application_id", applicationId)
    .maybeSingle();
  let isApproved = false;

  if (brief?.approved_by && brief.approved_version_id) {
    const { data: version } = await admin
      .from("brief_versions")
      .select("content_hash")
      .eq("id", brief.approved_version_id)
      .maybeSingle();
    isApproved = version?.content_hash === live.hash;
  }

  return { document: live.document, isApproved };
}

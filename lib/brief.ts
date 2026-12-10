import { redirect } from "next/navigation";

import {
  buildLiveBriefDocument,
  getApprovedBriefDocument,
  getBriefHistory,
  loadBriefDocumentContext,
  type BriefHistory,
} from "@/lib/brief-versions";
import type {
  BriefDocumentContext,
  DonorBriefDocument,
} from "@/lib/donor-brief-view";
import { requireReviewerPageAccess } from "@/lib/review";
import { getRequestBaseUrl } from "@/lib/site-url";
import {
  parseVoiceAlignmentInsight,
  type VoiceAlignmentInsight,
} from "@/lib/voice-alignment";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Applications,
  BriefVersion,
  DonorBrief,
  Organizations,
  VoiceAlignmentSummaryRecord,
} from "@/lib/supabase/types";

export type PublicVoiceAlignmentData = {
  generatedAt: string;
  status: "aligned" | "misaligned" | "partially_aligned";
  summary: VoiceAlignmentInsight;
};

export type BriefEditorData = {
  application: Applications;
  /** When the second reviewer approved this brief, if one has. */
  approvedAt: string | null;
  approvedByEmail: string | null;
  /** The hash of the approved version, if there is one. */
  approvedHash: string | null;
  brief: DonorBrief | null;
  /** Everything around the author's words, for the editor's live preview. */
  context: BriefDocumentContext | null;
  /** The signed-in person has a clear Brief-author declaration on record. */
  hasAuthorDeclaration: boolean;
  history: BriefHistory | null;
  /** True when the signed-in reviewer wrote this brief, so cannot approve it. */
  isAuthor: boolean;
  /** The Brief as it stands, built exactly as donors would read it. */
  live: { document: DonorBriefDocument; hash: string } | null;
  org: Organizations;
  publicUrl: string | null;
  /**
   * The AI Voice Alignment synthesis's insight, offered to the author as a
   * starting point. Staff only; never part of the donor document.
   */
  voiceAlignmentDraft: string | null;
};

export async function getBriefEditorData(
  applicationId: string,
): Promise<BriefEditorData> {
  const context = await requireReviewerPageAccess();
  const admin = createAdminClient();
  const { data: application } = await admin
    .from("applications")
    .select("*")
    .eq("id", applicationId)
    .maybeSingle();
  const resolvedApplication = application as Applications | null;

  if (!resolvedApplication) {
    redirect("/dashboard");
  }

  const [
    { data: organization },
    { data: brief },
    { data: voiceAlignment },
    { count: authorDeclarations },
  ] = await Promise.all([
    admin
      .from("organizations")
      .select("*")
      .eq("id", resolvedApplication.organization_id)
      .maybeSingle(),
    admin
      .from("donor_briefs")
      .select("*")
      .eq("application_id", applicationId)
      .order("generated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("voice_alignment_summaries")
      .select("*")
      .eq("application_id", applicationId)
      .maybeSingle(),
    admin
      .from("assessment_declarations")
      .select("id", { count: "exact", head: true })
      .eq("application_id", applicationId)
      .eq("declarant_id", context.user.id)
      .eq("role", "brief_author")
      .eq("has_disqualifying_conflict", false),
  ]);

  const resolvedOrganization = organization as Organizations | null;

  if (!resolvedOrganization) {
    redirect("/dashboard");
  }

  const resolvedBrief = brief as DonorBrief | null;
  const baseUrl = getRequestBaseUrl();
  const documentContext = await loadBriefDocumentContext(
    admin,
    resolvedApplication,
    resolvedBrief,
  );
  const live =
    resolvedBrief && documentContext
      ? await buildLiveBriefDocument(admin, resolvedApplication, resolvedBrief)
      : null;
  const history = resolvedBrief
    ? await getBriefHistory(admin, resolvedBrief.id)
    : null;
  const approvedHash =
    resolvedBrief?.approved_version_id && history
      ? (history.versions.find(
          (version) => version.id === resolvedBrief.approved_version_id,
        )?.hash ?? null)
      : null;

  let approvedByEmail: string | null = null;
  if (resolvedBrief?.approved_by) {
    const { data: approver } = await admin.auth.admin.getUserById(
      resolvedBrief.approved_by,
    );
    approvedByEmail = approver.user?.email ?? null;
  }

  const summaryRecord =
    (voiceAlignment as VoiceAlignmentSummaryRecord | null) ?? null;
  const insight =
    summaryRecord && summaryRecord.status !== "insufficient_data"
      ? parseVoiceAlignmentInsight(summaryRecord.summary)
      : null;

  return {
    application: resolvedApplication,
    approvedAt: resolvedBrief?.approved_at ?? null,
    approvedByEmail,
    approvedHash,
    brief: resolvedBrief,
    context: documentContext,
    hasAuthorDeclaration: (authorDeclarations ?? 0) > 0,
    history,
    isAuthor: Boolean(
      resolvedBrief && resolvedBrief.generated_by === context.user.id,
    ),
    live,
    org: resolvedOrganization,
    publicUrl:
      resolvedBrief?.published && resolvedBrief.slug
        ? `${baseUrl}/donors/${resolvedBrief.slug}`
        : null,
    voiceAlignmentDraft: insight?.alignment_insight?.trim() || null,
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
  const { data: application } = await admin
    .from("applications")
    .select("*")
    .eq("id", applicationId)
    .maybeSingle();
  const resolvedApplication = application as Applications | null;

  if (!resolvedApplication) {
    redirect("/dashboard");
  }

  const { data: brief } = await admin
    .from("donor_briefs")
    .select("*")
    .eq("application_id", applicationId)
    .order("generated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const resolvedBrief = brief as DonorBrief | null;

  if (!resolvedBrief) {
    redirect(`/applications/${applicationId}/brief`);
  }

  const live = await buildLiveBriefDocument(
    admin,
    resolvedApplication,
    resolvedBrief,
  );

  if (!live) {
    redirect(`/applications/${applicationId}/brief`);
  }

  let isApproved = false;
  if (resolvedBrief.approved_by && resolvedBrief.approved_version_id) {
    const { data: version } = await admin
      .from("brief_versions")
      .select("content_hash")
      .eq("id", resolvedBrief.approved_version_id)
      .maybeSingle();
    isApproved =
      (version as Pick<BriefVersion, "content_hash"> | null)?.content_hash ===
      live.hash;
  }

  return { document: live.document, isApproved };
}

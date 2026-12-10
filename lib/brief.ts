import { redirect } from "next/navigation";

import {
  buildBriefDiligence,
  type BriefDiligenceItem,
} from "@/lib/brief-diligence";
import { getRelationalDiligenceStatus } from "@/lib/diligence";
import type { DonorRelationalDiligence } from "@/lib/donor-brief-view";
import { requireReviewerPageAccess } from "@/lib/review";
import { getRequestBaseUrl } from "@/lib/site-url";
import {
  parseVoiceAlignmentInsight,
  type VoiceAlignmentInsight,
} from "@/lib/voice-alignment";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Applications,
  DiligenceEngagement,
  DonorBrief,
  ExternalCheck,
  Organizations,
  Score,
  VoiceAlignmentSummaryRecord,
} from "@/lib/supabase/types";

export type BriefEditorData = {
  application: Applications;
  /** When the second reviewer approved this brief, if one has. */
  approvedAt: string | null;
  approvedByEmail: string | null;
  brief: DonorBrief | null;
  /** The record behind the Brief's "Diligence completed" panel; null if it could not be read. */
  diligence: BriefDiligenceItem[] | null;
  /** True when the signed-in reviewer wrote this brief, so cannot approve it. */
  isAuthor: boolean;
  isStale: boolean;
  org: Organizations;
  publicUrl: string | null;
};

export type PublicVoiceAlignmentData = {
  generatedAt: string;
  status: "aligned" | "misaligned" | "partially_aligned";
  summary: VoiceAlignmentInsight;
};

export type PublicBriefData = {
  application: Applications;
  brief: DonorBrief;
  /**
   * The record behind the Brief's diligence panel, when the caller asked for
   * it; null if it could not be read.
   */
  diligence?: BriefDiligenceItem[] | null;
  externalChecks: ExternalCheck[];
  isStale: boolean;
  latestScore: Score | null;
  org: Organizations;
  /** Decision B4: whether SAVE has spent in-person time with the leadership. */
  relationalDiligence: DonorRelationalDiligence;
  scoreRecommendation: string;
  scoreSummary: {
    doctrine: number;
    external: number;
    financial: number;
    fruit: number;
    governance: number;
    leadership: number;
    max: number;
    total: number;
  };
  voiceAlignment: PublicVoiceAlignmentData | null;
};

function isBriefStale(
  applicationUpdatedAt: string | null | undefined,
  briefGeneratedAt: string | null | undefined,
) {
  if (!applicationUpdatedAt || !briefGeneratedAt) {
    return false;
  }

  const applicationUpdatedAtMs = Date.parse(applicationUpdatedAt);
  const briefGeneratedAtMs = Date.parse(briefGeneratedAt);

  if (
    Number.isNaN(applicationUpdatedAtMs) ||
    Number.isNaN(briefGeneratedAtMs)
  ) {
    return false;
  }

  return applicationUpdatedAtMs > briefGeneratedAtMs;
}

export type BriefExportData = PublicBriefData;

function resolvePublicVoiceAlignment(
  brief: DonorBrief | null,
  summaryRecord: VoiceAlignmentSummaryRecord | null,
): PublicVoiceAlignmentData | null {
  if (!brief?.include_voice_alignment || !summaryRecord) {
    return null;
  }

  if (summaryRecord.status === "insufficient_data") {
    return null;
  }

  const summary = parseVoiceAlignmentInsight(summaryRecord.summary);

  if (!summary) {
    return null;
  }

  return {
    generatedAt: summaryRecord.generated_at,
    status: summaryRecord.status,
    summary,
  };
}

function getScoreRecommendation(score: Score | null) {
  if (!score) {
    return "Not scored";
  }

  if (score.is_hard_stop) {
    return "Hard stop";
  }

  if ((score.total_score ?? 0) >= 80) {
    return "Recommend";
  }

  if ((score.total_score ?? 0) >= 65) {
    return "Proceed with caution";
  }

  return "Decline";
}

function buildScoreSummary(score: Score | null) {
  return {
    doctrine: score?.doctrine_score ?? 0,
    external: score?.external_trust_score ?? 0,
    financial: score?.financial_score ?? 0,
    fruit: score?.fruit_score ?? 0,
    governance: score?.governance_score ?? 0,
    leadership: score?.leadership_score ?? 0,
    max: 100,
    total: score?.total_score ?? 0,
  };
}

type AdminClient = ReturnType<typeof createAdminClient>;

function toRelationalDiligence(
  engagements: DiligenceEngagement[] | null,
  application: Applications,
): DonorRelationalDiligence {
  const status = getRelationalDiligenceStatus(engagements ?? [], application);

  return { exception: status.exception, met: status.met };
}

/**
 * Reads what the "Diligence completed" panel may claim for an application:
 * counts only, so no record content leaves this function. Returns null when any
 * read fails, so the panel is left out rather than showing a wrong answer.
 */
async function loadBriefDiligence(
  admin: AdminClient,
  application: Applications,
  brief: DonorBrief | null,
): Promise<BriefDiligenceItem[] | null> {
  const applicationId = application.id;
  const count = { count: "exact", head: true } as const;
  const results = await Promise.all([
    admin
      .from("inquiry_events")
      .select("id", count)
      .eq("application_id", applicationId)
      .eq("kind", "approved"),
    admin
      .from("scores")
      .select("id", count)
      .eq("application_id", applicationId),
    admin
      .from("risk_flags")
      .select("id", count)
      .eq("application_id", applicationId)
      .eq("resolved", false),
    admin
      .from("documents")
      .select("id", count)
      .eq("application_id", applicationId),
    admin
      .from("documents")
      .select("id", count)
      .eq("application_id", applicationId)
      .eq("reviewed", false),
    admin
      .from("external_checks")
      .select("id", count)
      .eq("application_id", applicationId),
    admin
      .from("reviewer_notes")
      .select("id", count)
      .eq("application_id", applicationId),
  ]);
  const vetting = await admin
    .from("vetting_responses")
    .select("submitted_at")
    .eq("application_id", applicationId)
    .maybeSingle();

  if (vetting.error || results.some((result) => result.error)) {
    return null;
  }

  const [
    inquiryApprovals,
    scores,
    unresolvedFlags,
    documents,
    unreviewedDocuments,
    externalChecks,
    reviewerNotes,
  ] = results.map((result) => result.count ?? 0);

  return buildBriefDiligence({
    applicationStatus: application.status ?? null,
    briefApproved: Boolean(brief?.approved_by),
    completeApplicationSubmittedAt: vetting.data?.submitted_at ?? null,
    decisionRecorded: Boolean(application.decision),
    documentCount: documents,
    externalCheckCount: externalChecks,
    inquiryApprovalRecorded: inquiryApprovals > 0,
    reviewerNoteCount: reviewerNotes,
    scoreCount: scores,
    unresolvedRiskFlagCount: unresolvedFlags,
    unreviewedDocumentCount: unreviewedDocuments,
  });
}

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

  const [{ data: organization }, { data: brief }] = await Promise.all([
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
  ]);

  const resolvedOrganization = organization as Organizations | null;

  if (!resolvedOrganization) {
    redirect("/dashboard");
  }

  const resolvedBrief = brief as DonorBrief | null;
  const baseUrl = getRequestBaseUrl();

  const diligence = await loadBriefDiligence(
    admin,
    resolvedApplication,
    resolvedBrief,
  );

  let approvedByEmail: string | null = null;
  if (resolvedBrief?.approved_by) {
    const { data: approver } = await admin.auth.admin.getUserById(
      resolvedBrief.approved_by,
    );
    approvedByEmail = approver.user?.email ?? null;
  }

  return {
    application: resolvedApplication,
    approvedAt: resolvedBrief?.approved_at ?? null,
    approvedByEmail,
    brief: resolvedBrief,
    diligence,
    isAuthor: Boolean(
      resolvedBrief && resolvedBrief.generated_by === context.user.id,
    ),
    isStale: isBriefStale(
      resolvedApplication.updated_at,
      resolvedBrief?.generated_at,
    ),
    org: resolvedOrganization,
    publicUrl:
      resolvedBrief?.published && resolvedBrief.slug
        ? `${baseUrl}/donors/${resolvedBrief.slug}`
        : null,
  };
}

export async function getPublishedBriefBySlug(
  slug: string,
  options: { includeDiligence?: boolean } = {},
): Promise<PublicBriefData | null> {
  const admin = createAdminClient();
  const { data: brief } = await admin
    .from("donor_briefs")
    .select("*")
    .eq("slug", slug)
    .eq("published", true)
    // B3: the public brief page is donor-facing, so it carries the same
    // second-reviewer gate as the donor library.
    .not("approved_by", "is", null)
    .maybeSingle();
  const resolvedBrief = brief as DonorBrief | null;

  if (!resolvedBrief) {
    return null;
  }

  const { data: application } = await admin
    .from("applications")
    .select("*")
    .eq("id", resolvedBrief.application_id)
    .maybeSingle();
  const resolvedApplication = application as Applications | null;

  if (!resolvedApplication) {
    return null;
  }

  const [
    { data: organization },
    { data: externalChecks },
    { data: scores },
    { data: voiceAlignmentSummary },
    { data: engagements },
  ] = await Promise.all([
    admin
      .from("organizations")
      .select("*")
      .eq("id", resolvedApplication.organization_id)
      .maybeSingle(),
    admin
      .from("external_checks")
      .select("*")
      .eq("application_id", resolvedApplication.id)
      .order("checked_at", { ascending: false }),
    admin
      .from("scores")
      .select("*")
      .eq("application_id", resolvedApplication.id)
      .order("calculated_at", { ascending: false }),
    admin
      .from("voice_alignment_summaries")
      .select("*")
      .eq("application_id", resolvedApplication.id)
      .maybeSingle(),
    admin
      .from("diligence_engagements")
      .select("*")
      .eq("application_id", resolvedApplication.id),
  ]);
  const resolvedOrganization = organization as Organizations | null;
  const resolvedExternalChecks = (externalChecks ?? []) as ExternalCheck[];
  const latestScore = ((scores ?? []) as Score[])[0] ?? null;
  const resolvedVoiceAlignmentSummary =
    (voiceAlignmentSummary as VoiceAlignmentSummaryRecord | null) ?? null;

  if (!resolvedOrganization) {
    return null;
  }

  const diligence = options.includeDiligence
    ? await loadBriefDiligence(admin, resolvedApplication, resolvedBrief)
    : undefined;

  return {
    application: resolvedApplication,
    brief: resolvedBrief,
    diligence,
    externalChecks: resolvedExternalChecks,
    isStale: isBriefStale(
      resolvedApplication.updated_at,
      resolvedBrief.generated_at,
    ),
    latestScore,
    org: resolvedOrganization,
    relationalDiligence: toRelationalDiligence(
      (engagements ?? []) as DiligenceEngagement[],
      resolvedApplication,
    ),
    scoreRecommendation: getScoreRecommendation(latestScore),
    scoreSummary: buildScoreSummary(latestScore),
    voiceAlignment: resolvePublicVoiceAlignment(
      resolvedBrief,
      resolvedVoiceAlignmentSummary,
    ),
  };
}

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

  const [
    { data: organization },
    { data: brief },
    { data: externalChecks },
    { data: scores },
    { data: voiceAlignmentSummary },
    { data: engagements },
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
      .from("external_checks")
      .select("*")
      .eq("application_id", applicationId)
      .order("checked_at", { ascending: false }),
    admin
      .from("scores")
      .select("*")
      .eq("application_id", applicationId)
      .order("calculated_at", { ascending: false }),
    admin
      .from("voice_alignment_summaries")
      .select("*")
      .eq("application_id", applicationId)
      .maybeSingle(),
    admin
      .from("diligence_engagements")
      .select("*")
      .eq("application_id", applicationId),
  ]);

  const resolvedOrganization = organization as Organizations | null;
  const resolvedBrief = brief as DonorBrief | null;
  const resolvedExternalChecks = (externalChecks ?? []) as ExternalCheck[];
  const latestScore = ((scores ?? []) as Score[])[0] ?? null;
  const resolvedVoiceAlignmentSummary =
    (voiceAlignmentSummary as VoiceAlignmentSummaryRecord | null) ?? null;

  if (!resolvedOrganization || !resolvedBrief) {
    redirect(`/applications/${applicationId}/brief`);
  }

  return {
    application: resolvedApplication,
    brief: resolvedBrief,
    externalChecks: resolvedExternalChecks,
    isStale: isBriefStale(
      resolvedApplication.updated_at,
      resolvedBrief.generated_at,
    ),
    latestScore,
    org: resolvedOrganization,
    relationalDiligence: toRelationalDiligence(
      (engagements ?? []) as DiligenceEngagement[],
      resolvedApplication,
    ),
    scoreRecommendation: getScoreRecommendation(latestScore),
    scoreSummary: buildScoreSummary(latestScore),
    voiceAlignment: resolvePublicVoiceAlignment(
      resolvedBrief,
      resolvedVoiceAlignmentSummary,
    ),
  };
}

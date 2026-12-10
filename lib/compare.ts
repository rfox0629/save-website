import "server-only";

import { parseReviewerSummary } from "@/lib/ai/reviewerSummary";
import { requireDonorBriefs } from "@/lib/donors";
import { getPublishedBriefBySlug, type PublicBriefData } from "@/lib/brief";
import {
  getApprovedBriefContent,
  getDonorExternalSignals,
  getDonorSaveTier,
} from "@/lib/donor-brief-view";
import { getRelationalDiligenceStatus } from "@/lib/diligence";
import { getSaveTier, type SaveTier } from "@/lib/save-tier";
import {
  getRecommendationLevel,
  requireReviewerPageAccess,
} from "@/lib/review";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Applications,
  DiligenceEngagement,
  ExternalCheck,
  Organizations,
  Score,
  VoiceAlignmentSummaryRecord,
} from "@/lib/supabase/types";

export type CompareOption = {
  label: string;
  value: string;
};

export type CompareRecord = {
  categoryAssessments: Array<{
    assessment: string;
    confidence: string;
    label: string;
  }>;
  executiveSummary: string;
  externalSignals: Array<{
    label: string;
    status: string;
    summary: string;
  }>;
  followUpQuestions: string[];
  id: string;
  organizationName: string;
  recommendation: string;
  saveTier: SaveTier;
  topRisks: string[];
  topStrengths: string[];
};

export type ComparisonPageData = {
  left: CompareRecord | null;
  leftValue: string | null;
  options: CompareOption[];
  right: CompareRecord | null;
  rightValue: string | null;
};

function getCheckSignal(
  checks: ExternalCheck[],
  source: string,
  label: string,
) {
  const check = checks.find((item) => item.source === source);

  if (!check) {
    return null;
  }

  const raw =
    check.raw_result &&
    typeof check.raw_result === "object" &&
    !Array.isArray(check.raw_result)
      ? (check.raw_result as Record<string, unknown>)
      : null;

  const status =
    source === "charity_navigator" && typeof raw?.status === "string"
      ? raw.status
      : check.status;
  const summary =
    source === "charity_navigator" && typeof raw?.note === "string"
      ? raw.note
      : (check.summary ?? "No summary available.");

  return {
    label,
    status,
    summary,
  };
}

function buildCompareRecord({
  application,
  checks,
  engagements,
  fallbackRecommendation,
  org,
  voiceAlignmentStatus,
}: {
  application: Applications;
  checks: ExternalCheck[];
  /** Omit to leave the relational-diligence gate out of the tier entirely. */
  engagements?: DiligenceEngagement[];
  fallbackRecommendation: string;
  org: Organizations;
  voiceAlignmentStatus?: VoiceAlignmentSummaryRecord["status"] | null;
}): CompareRecord {
  const summary = parseReviewerSummary(application.ai_summary);
  const topRisks = summary?.top_risks ?? [];
  const topStrengths = summary?.top_strengths ?? [];
  const recommendation = summary?.recommendation ?? fallbackRecommendation;
  // Decision B4: the top tier is not reachable on paperwork alone.
  const relational = engagements
    ? getRelationalDiligenceStatus(engagements, application)
    : null;
  const saveTier = getSaveTier({
    categoryConfidences: summary
      ? [
          summary.leadership_integrity.confidence,
          summary.doctrine.confidence,
          summary.governance.confidence,
          summary.financial_stewardship.confidence,
          summary.fruit.confidence,
        ]
      : [],
    recommendation,
    relationalDiligence: relational
      ? { exception: relational.exception, met: relational.met }
      : null,
    risks: topRisks,
    strengths: topStrengths,
    voiceAlignmentStatus,
  });

  return {
    categoryAssessments: summary
      ? [
          {
            assessment: summary.leadership_integrity.assessment,
            confidence: summary.leadership_integrity.confidence,
            label: "Leadership Integrity",
          },
          {
            assessment: summary.doctrine.assessment,
            confidence: summary.doctrine.confidence,
            label: "Doctrine",
          },
          {
            assessment: summary.governance.assessment,
            confidence: summary.governance.confidence,
            label: "Governance",
          },
          {
            assessment: summary.financial_stewardship.assessment,
            confidence: summary.financial_stewardship.confidence,
            label: "Financial Stewardship",
          },
          {
            assessment: summary.fruit.assessment,
            confidence: summary.fruit.confidence,
            label: "Fruit",
          },
        ]
      : [],
    executiveSummary:
      summary?.executive_summary ?? "AI summary not available yet.",
    externalSignals: [
      getCheckSignal(checks, "irs_teos", "IRS"),
      getCheckSignal(checks, "charity_navigator", "Charity Navigator"),
      getCheckSignal(checks, "website", "Website"),
      getCheckSignal(checks, "news_search", "Reputation"),
    ].filter((item): item is NonNullable<typeof item> => Boolean(item)),
    followUpQuestions: summary?.follow_up_questions ?? [],
    id: application.id,
    organizationName: org.legal_name,
    recommendation,
    saveTier,
    topRisks,
    topStrengths,
  };
}

/**
 * A published Brief as the donor comparison shows it: the approved Brief's
 * own words, the donor tier and plain-word External Signals (review items N1
 * and N21). The AI reviewer summary, its category assessments and its
 * follow-up questions stay in the staff comparison.
 */
export function buildDonorCompareRecord(data: PublicBriefData): CompareRecord {
  const approved = getApprovedBriefContent(data.brief);

  return {
    categoryAssessments: [],
    executiveSummary:
      approved.description ?? "No executive summary is available yet.",
    externalSignals: getDonorExternalSignals(data.externalChecks),
    followUpQuestions: [],
    id: data.application.id,
    organizationName: data.org.legal_name,
    recommendation: approved.recommendation ?? data.scoreRecommendation,
    saveTier: getDonorSaveTier({
      brief: data.brief,
      relationalDiligence: data.relationalDiligence,
      voiceAlignmentStatus: data.voiceAlignment?.status ?? null,
    }),
    topRisks: approved.cautions,
    topStrengths: approved.commendations,
  };
}

function normalizeRecommendation(value: string) {
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export async function getReviewerComparisonPageData(
  leftValue?: string,
  rightValue?: string,
): Promise<ComparisonPageData> {
  await requireReviewerPageAccess();

  const admin = createAdminClient();
  const [
    { data: applications },
    { data: organizations },
    { data: scores },
    { data: voiceAlignmentSummaries },
  ] = await Promise.all([
    admin
      .from("applications")
      .select("*")
      .order("created_at", { ascending: false }),
    admin.from("organizations").select("*"),
    admin
      .from("scores")
      .select("*")
      .order("calculated_at", { ascending: false }),
    admin.from("voice_alignment_summaries").select("*"),
  ]);

  const applicationRows = (applications ?? []) as Applications[];
  const organizationRows = (organizations ?? []) as Organizations[];
  const scoreRows = (scores ?? []) as Score[];
  const organizationMap = new Map(
    organizationRows.map((organization) => [organization.id, organization]),
  );
  const latestScoreMap = new Map<string, Score>();
  const voiceAlignmentMap = new Map<string, VoiceAlignmentSummaryRecord>();

  for (const score of scoreRows) {
    if (!latestScoreMap.has(score.application_id)) {
      latestScoreMap.set(score.application_id, score);
    }
  }

  for (const summary of (voiceAlignmentSummaries ??
    []) as VoiceAlignmentSummaryRecord[]) {
    if (!voiceAlignmentMap.has(summary.application_id)) {
      voiceAlignmentMap.set(summary.application_id, summary);
    }
  }

  const comparableApplications = applicationRows
    .map((application) => ({
      application,
      organization: organizationMap.get(application.organization_id) ?? null,
    }))
    .filter(
      (
        item,
      ): item is { application: Applications; organization: Organizations } =>
        Boolean(item.organization),
    );

  const options = comparableApplications.map((item) => ({
    label: item.organization.legal_name,
    value: item.application.id,
  }));
  const resolvedLeftValue = leftValue ?? options[0]?.value ?? null;
  const resolvedRightValue =
    rightValue ??
    options.find((item) => item.value !== resolvedLeftValue)?.value ??
    resolvedLeftValue;

  const selectedIds = [resolvedLeftValue, resolvedRightValue].filter(
    (value): value is string => Boolean(value),
  );

  const { data: externalChecks } = selectedIds.length
    ? await admin
        .from("external_checks")
        .select("*")
        .in("application_id", selectedIds)
        .order("checked_at", { ascending: false })
    : { data: [] as ExternalCheck[] };

  const checksByApplication = (
    (externalChecks ?? []) as ExternalCheck[]
  ).reduce<Map<string, ExternalCheck[]>>((map, check) => {
    const current = map.get(check.application_id) ?? [];
    current.push(check);
    map.set(check.application_id, current);
    return map;
  }, new Map());

  const { data: engagementRows } = selectedIds.length
    ? await admin
        .from("diligence_engagements")
        .select("*")
        .in("application_id", selectedIds)
    : { data: [] as DiligenceEngagement[] };

  const engagementsByApplication = (
    (engagementRows ?? []) as DiligenceEngagement[]
  ).reduce<Map<string, DiligenceEngagement[]>>((map, engagement) => {
    const current = map.get(engagement.application_id) ?? [];
    current.push(engagement);
    map.set(engagement.application_id, current);
    return map;
  }, new Map());

  function buildSelectedRecord(applicationId: string | null) {
    if (!applicationId) {
      return null;
    }

    const match = comparableApplications.find(
      (item) => item.application.id === applicationId,
    );

    if (!match) {
      return null;
    }

    return buildCompareRecord({
      application: match.application,
      checks: checksByApplication.get(applicationId) ?? [],
      engagements: engagementsByApplication.get(applicationId) ?? [],
      fallbackRecommendation: normalizeRecommendation(
        getRecommendationLevel(latestScoreMap.get(applicationId) ?? null),
      ),
      org: match.organization,
      voiceAlignmentStatus:
        voiceAlignmentMap.get(applicationId)?.status ?? null,
    });
  }

  return {
    left: buildSelectedRecord(resolvedLeftValue),
    leftValue: resolvedLeftValue,
    options,
    right: buildSelectedRecord(resolvedRightValue),
    rightValue: resolvedRightValue,
  };
}

export async function getDonorComparisonPageData(
  leftValue?: string,
  rightValue?: string,
): Promise<
  ComparisonPageData & {
    canPreview: boolean;
    currentViewMode: "admin" | "donor" | "ministry";
    userEmail: string | null;
  }
> {
  const { briefs, canPreview, currentViewMode, userEmail } =
    await requireDonorBriefs();
  const options = briefs.map((brief) => ({
    label: brief.organization.legal_name,
    value: brief.slug ?? brief.id,
  }));
  const resolvedLeftValue = leftValue ?? options[0]?.value ?? null;
  const resolvedRightValue =
    rightValue ??
    options.find((item) => item.value !== resolvedLeftValue)?.value ??
    resolvedLeftValue;

  async function loadRecord(slug: string | null) {
    if (!slug) {
      return null;
    }

    const data = await getPublishedBriefBySlug(slug);

    return data ? buildDonorCompareRecord(data) : null;
  }

  return {
    canPreview,
    currentViewMode,
    left: await loadRecord(resolvedLeftValue),
    leftValue: resolvedLeftValue,
    options,
    right: await loadRecord(resolvedRightValue),
    rightValue: resolvedRightValue,
    userEmail,
  };
}

import "server-only";

import { getConflictedApplications } from "@/lib/declarations";
import { parseReviewerSummary } from "@/lib/ai/reviewerSummary";
import { requireDonorLibrary } from "@/lib/donors";
import { AI_LABEL, isAiWrittenCheck } from "@/lib/evidence-classes";
import type { FullBrief } from "@/lib/brief-access";
import {
  getRecommendationLevel,
  requireReviewerPageAccess,
} from "@/lib/review";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Applications,
  ExternalCheck,
  Organizations,
  Score,
} from "@/lib/supabase/types";
import {
  formatDay,
  getAssessmentValidity,
  VALIDITY_LABEL,
  type AssessmentValidity,
} from "@/lib/validity";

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
  /**
   * Donors: the approved level. Staff: what the score indicates, labelled as
   * such; never an official recommendation (decisions M-1, M-2).
   */
  recommendation: string;
  /** Staff only: the AI reviewer summary's triage, labelled as AI (P-2). */
  aiTriage: string | null;
  topRisks: string[];
  topStrengths: string[];
  /** When SAVE assessed it, and whether that still stands (M-5). */
  validity: string | null;
};

export type ComparisonPageData = {
  left: CompareRecord | null;
  leftValue: string | null;
  options: CompareOption[];
  right: CompareRecord | null;
  rightValue: string | null;
};

function describeValidity(
  validity: Omit<AssessmentValidity, "withdrawnOn"> | null,
) {
  return validity
    ? `Assessed ${formatDay(validity.assessedOn)} · Next review ${formatDay(validity.nextReviewOn)} · ${VALIDITY_LABEL[validity.status]}`
    : null;
}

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
  const text =
    source === "charity_navigator" && typeof raw?.note === "string"
      ? raw.note
      : (check.summary ?? "No summary available.");
  const summary = isAiWrittenCheck(check) ? `${text} (${AI_LABEL})` : text;

  return {
    label,
    status,
    summary,
  };
}

function buildCompareRecord({
  application,
  checks,
  fallbackRecommendation,
  org,
}: {
  application: Applications;
  checks: ExternalCheck[];
  fallbackRecommendation: string;
  org: Organizations;
}): CompareRecord {
  const summary = parseReviewerSummary(application.ai_summary);
  const topRisks = summary?.top_risks ?? [];
  const topStrengths = summary?.top_strengths ?? [];
  const recommendation = `Score indicates: ${fallbackRecommendation}`;
  const aiTriage = summary?.recommendation ?? null;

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
      getCheckSignal(checks, "news_search", "Public reports"),
    ].filter((item): item is NonNullable<typeof item> => Boolean(item)),
    followUpQuestions: summary?.follow_up_questions ?? [],
    id: application.id,
    organizationName: org.legal_name,
    recommendation,
    aiTriage,
    topRisks,
    topStrengths,
    validity: describeValidity(
      getAssessmentValidity(application.decision_date),
    ),
  };
}

/**
 * A published Brief as the donor comparison shows it: the approved version's
 * own document (decisions F-4, F-5, F-7). The AI reviewer summary, its
 * category assessments and its follow-up questions stay in the staff
 * comparison.
 */
export function buildDonorCompareRecord({
  document,
  slug,
  validity,
}: FullBrief): CompareRecord {
  return {
    categoryAssessments: [],
    executiveSummary:
      document.summary ?? "No ministry summary is available yet.",
    externalSignals: document.externalChecks.rows.map((row) => ({
      label: row.label,
      status: row.result,
      summary: row.sentence,
    })),
    followUpQuestions: [],
    id: slug,
    organizationName: document.organization.name,
    recommendation: document.recommendation.level ?? "Recommendation pending",
    aiTriage: null,
    topRisks: document.cautions,
    topStrengths: document.commendations,
    validity: describeValidity(validity),
  };
}

export async function getReviewerComparisonPageData(
  leftValue?: string,
  rightValue?: string,
): Promise<ComparisonPageData> {
  const { user } = await requireReviewerPageAccess();

  const admin = createAdminClient();
  const conflicts = await getConflictedApplications(admin, user.id);
  const [{ data: applications }, { data: organizations }, { data: scores }] =
    await Promise.all([
      admin
        .from("applications")
        .select("*")
        .order("created_at", { ascending: false }),
      admin.from("organizations").select("*"),
      admin
        .from("scores")
        .select("*")
        .order("calculated_at", { ascending: false }),
    ]);

  const applicationRows = ((applications ?? []) as Applications[]).filter(
    ({ id }) => !conflicts.has(id),
  );
  const organizationRows = (organizations ?? []) as Organizations[];
  const scoreRows = (scores ?? []) as Score[];
  const organizationMap = new Map(
    organizationRows.map((organization) => [organization.id, organization]),
  );
  const latestScoreMap = new Map<string, Score>();

  for (const score of scoreRows) {
    if (!latestScoreMap.has(score.application_id)) {
      latestScoreMap.set(score.application_id, score);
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
      fallbackRecommendation: getRecommendationLevel(
        latestScoreMap.get(applicationId) ?? null,
      ),
      org: match.organization,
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
    await requireDonorLibrary();
  const options = briefs.map((brief) => ({
    label: brief.document.organization.name,
    value: brief.slug,
  }));
  const resolvedLeftValue = leftValue ?? options[0]?.value ?? null;
  const resolvedRightValue =
    rightValue ??
    options.find((item) => item.value !== resolvedLeftValue)?.value ??
    resolvedLeftValue;

  function findRecord(slug: string | null) {
    const brief = briefs.find((item) => item.slug === slug);

    return brief ? buildDonorCompareRecord(brief) : null;
  }

  return {
    canPreview,
    currentViewMode,
    left: findRecord(resolvedLeftValue),
    leftValue: resolvedLeftValue,
    options,
    right: findRecord(resolvedRightValue),
    rightValue: resolvedRightValue,
    userEmail,
  };
}

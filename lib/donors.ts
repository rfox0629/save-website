import { redirect } from "next/navigation";

import { createAdminClient } from "@/lib/supabase/admin";
import { getPathForRole } from "@/lib/auth";
import { getRelationalDiligenceStatus } from "@/lib/diligence";
import {
  buildPublishedBriefCard,
  type PublishedBriefCard,
} from "@/lib/donor-brief-view";
import { getViewerContext } from "@/lib/view-mode";
import { parseVoiceAlignmentInsight } from "@/lib/voice-alignment";
import type {
  Applications,
  DiligenceEngagement,
  DonorBrief,
  Organizations,
  RiskFlag,
  Score,
  VoiceAlignmentSummaryRecord,
} from "@/lib/supabase/types";

/**
 * The donor library. Each card is built from the approved Brief only and
 * carries only the fields the card displays (review items N1 and N24): see
 * `PublishedBriefCard` in lib/donor-brief-view.ts.
 */
export type { PublishedBriefCard };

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

function severityRank(severity: RiskFlag["severity"]) {
  switch (severity) {
    case "hard_stop":
      return 4;
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
    default:
      return 0;
  }
}

function getHighestSeverity(flags: RiskFlag[]) {
  if (flags.length === 0) {
    return null;
  }

  return (
    [...flags].sort(
      (left, right) =>
        severityRank(right.severity) - severityRank(left.severity),
    )[0]?.severity ?? null
  );
}

export async function requireDonorBriefs() {
  const viewer = await getViewerContext();

  if (!viewer.userId) {
    redirect("/login");
  }

  if (!viewer.realRole) {
    redirect("/login");
  }

  if (
    viewer.realRole !== "donor" &&
    !(viewer.canPreview && viewer.currentViewMode === "donor")
  ) {
    redirect(getPathForRole(viewer.realRole));
  }

  const admin = createAdminClient();
  const { data: briefs } = await admin
    .from("donor_briefs")
    .select("*")
    .eq("published", true)
    // B3: a brief reaches donors only after a second reviewer has approved it.
    .not("approved_by", "is", null)
    .order("published_at", { ascending: false });

  const resolvedBriefs = ((briefs ?? []) as DonorBrief[]).filter((brief) =>
    Boolean(brief.slug),
  );
  const organizationIds = Array.from(
    new Set(resolvedBriefs.map((brief) => brief.application_id)),
  );

  if (organizationIds.length === 0) {
    return {
      briefs: [] as PublishedBriefCard[],
      canPreview: viewer.canPreview,
      currentViewMode: viewer.currentViewMode,
      userEmail: viewer.userEmail,
    };
  }

  const { data: applications } = await admin
    .from("applications")
    .select("id, organization_id, relational_diligence_exception")
    .in("id", organizationIds);
  const resolvedApplications = (applications ?? []) as Array<
    Pick<
      Applications,
      "id" | "organization_id" | "relational_diligence_exception"
    >
  >;

  const applicationMap = new Map(
    resolvedApplications.map((application) => [application.id, application]),
  );
  const orgIds = Array.from(
    new Set(
      resolvedBriefs
        .map(
          (brief) => applicationMap.get(brief.application_id)?.organization_id,
        )
        .filter((value): value is string => Boolean(value)),
    ),
  );

  // Founder decision: library_visible gates the DONOR LIBRARY only. It is not a
  // global public-visibility flag — the public brief page stays gated solely by
  // published + second-reviewer approval, so listing a ministry in the library
  // and publishing its brief remain distinct actions.
  const { data: organizations } = await admin
    .from("organizations")
    .select("*")
    .in("id", orgIds)
    .eq("library_visible", true);

  const organizationMap = new Map(
    ((organizations ?? []) as Organizations[]).map((organization) => [
      organization.id,
      organization,
    ]),
  );

  const [scoresResult, flagsResult, voiceAlignmentResult] = await Promise.all([
    admin
      .from("scores")
      .select("*")
      .in("application_id", organizationIds)
      .order("calculated_at", { ascending: false }),
    admin.from("risk_flags").select("*").in("application_id", organizationIds),
    admin
      .from("voice_alignment_summaries")
      .select("*")
      .in("application_id", organizationIds),
  ]);

  const latestScoreMap = new Map<string, Score>();
  for (const score of (scoresResult.data ?? []) as Score[]) {
    if (!latestScoreMap.has(score.application_id)) {
      latestScoreMap.set(score.application_id, score);
    }
  }

  const flagsByApplication = new Map<string, RiskFlag[]>();
  for (const flag of (flagsResult.data ?? []) as RiskFlag[]) {
    const current = flagsByApplication.get(flag.application_id) ?? [];
    current.push(flag);
    flagsByApplication.set(flag.application_id, current);
  }

  const voiceAlignmentMap = new Map(
    ((voiceAlignmentResult.data ?? []) as VoiceAlignmentSummaryRecord[]).map(
      (record) => [record.application_id, record],
    ),
  );

  const { data: engagementRows } = await admin
    .from("diligence_engagements")
    .select("*")
    .in("application_id", organizationIds);
  const engagementsByApplication = new Map<string, DiligenceEngagement[]>();
  for (const engagement of (engagementRows ?? []) as DiligenceEngagement[]) {
    const current =
      engagementsByApplication.get(engagement.application_id) ?? [];
    current.push(engagement);
    engagementsByApplication.set(engagement.application_id, current);
  }

  return {
    canPreview: viewer.canPreview,
    currentViewMode: viewer.currentViewMode,
    userEmail: viewer.userEmail,
    briefs: resolvedBriefs
      .map((brief) => {
        const application = applicationMap.get(brief.application_id);
        const organization = application
          ? organizationMap.get(application.organization_id)
          : undefined;

        if (!organization || !application) {
          return null;
        }

        const score = latestScoreMap.get(application.id) ?? null;
        const flags = flagsByApplication.get(application.id) ?? [];
        // The brief decides whether Voice Alignment reaches donors, exactly as
        // the public brief page does, so the library card and the brief show
        // the same thing and compute the same tier.
        const voiceAlignmentRecord = brief.include_voice_alignment
          ? (voiceAlignmentMap.get(application.id) ?? null)
          : null;
        const voiceAlignmentSummary = parseVoiceAlignmentInsight(
          voiceAlignmentRecord?.summary ?? null,
        );
        // Decision B4: the top tier is not reachable on paperwork alone.
        const relational = getRelationalDiligenceStatus(
          engagementsByApplication.get(application.id) ?? [],
          application,
        );

        const card = buildPublishedBriefCard({
          brief,
          highestRiskSeverity: getHighestSeverity(flags),
          organization,
          relationalDiligence: {
            exception: relational.exception,
            met: relational.met,
          },
          riskFlagCount: flags.length,
          score,
          scoreRecommendation: getScoreRecommendation(score),
          voiceAlignment:
            voiceAlignmentSummary &&
            voiceAlignmentRecord &&
            voiceAlignmentRecord.status !== "insufficient_data"
              ? {
                  status: voiceAlignmentRecord.status,
                  summary: voiceAlignmentSummary,
                }
              : null,
        });

        return card;
      })
      .filter((brief): brief is PublishedBriefCard => brief !== null),
  };
}

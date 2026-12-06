import "server-only";

import type { PublishedBriefCard } from "@/lib/donors";
import type { Demonstration } from "@/lib/preview-demonstration";
import type { ResolvedPreview } from "@/lib/preview-links";
import { getSaveTier } from "@/lib/save-tier";
import type {
  Applications,
  DonorBrief,
  Organizations,
} from "@/lib/supabase/types";

/**
 * Builds the records the real SAVE components render from a ministry's
 * demonstration content. Nothing here is written anywhere: these objects exist
 * for one server render and carry no approval, publication or decision. The
 * identifiers are fixed placeholders that match no real row.
 */
export const DEMONSTRATION_SLUG = "demonstration";
const DEMO_ID = "00000000-0000-4000-8000-00000000d3e0";

export function demonstrationBrief(
  preview: ResolvedPreview,
  demo: Demonstration,
): DonorBrief | null {
  if (!demo.brief) {
    return null;
  }

  const brief: DonorBrief = {
    application_id: preview.application?.id ?? DEMO_ID,
    approved_actor_email: null,
    approved_actor_id: null,
    approved_actor_name: null,
    approved_at: null,
    approved_by: null,
    cautions: demo.brief.cautions,
    commendations: demo.brief.commendations,
    generated_actor_email: null,
    generated_actor_id: null,
    generated_actor_name: null,
    // The day the preview is viewed: a demonstration has no real draft date.
    generated_at: new Date().toISOString(),
    generated_by: null,
    headline: demo.brief.headline,
    id: DEMO_ID,
    include_voice_alignment: false,
    ministry_description: demo.brief.ministry_description,
    pdf_path: null,
    published: false,
    published_at: null,
    rationale: null,
    recommendation_level: demo.brief.recommendation_level,
    review_note: null,
    review_outcome: null,
    reviewed_actor_email: null,
    reviewed_actor_id: null,
    reviewed_actor_name: null,
    reviewed_at: null,
    reviewed_by: null,
    slug: DEMONSTRATION_SLUG,
  };
  return brief;
}

export function demonstrationApplication(
  preview: ResolvedPreview,
): Applications {
  const now = new Date().toISOString();
  return {
    ai_summary: null,
    ai_summary_generated_at: null,
    created_at: preview.application?.created_at ?? now,
    cycle_year: preview.application?.cycle_year ?? new Date().getFullYear(),
    decision: null,
    decision_actor_email: null,
    decision_actor_id: null,
    decision_actor_name: null,
    decision_date: null,
    decision_made_by: null,
    decision_notes: null,
    findings_shared_at: null,
    id: preview.application?.id ?? DEMO_ID,
    immersive_discernment_notes: null,
    immersive_discernment_status: null,
    organization_id: preview.organization.id,
    relational_diligence_exception: null,
    status: preview.application?.status ?? "inquiry_pending",
    updated_at: preview.application?.updated_at ?? now,
  } as Applications;
}

/** The one card the donor library shows inside a preview. */
export function demonstrationBriefCard(
  preview: ResolvedPreview,
  demo: Demonstration,
): PublishedBriefCard | null {
  if (!demo.brief) {
    return null;
  }

  const severities = ["low", "medium", "high", "hard_stop"] as const;
  const highest = demo.risk_flags.reduce<(typeof severities)[number] | null>(
    (current, flag) =>
      current === null ||
      severities.indexOf(flag.severity) > severities.indexOf(current)
        ? flag.severity
        : current,
    null,
  );

  return {
    aiSummary: null,
    application: {
      id: preview.application?.id ?? DEMO_ID,
      status: preview.application?.status ?? "inquiry_pending",
      updated_at: preview.application?.updated_at ?? new Date().toISOString(),
    },
    cautions: demo.brief.cautions,
    categorySummary: "Demonstration only: not a SAVE assessment",
    commendations: demo.brief.commendations,
    generated_at: new Date().toISOString(),
    headline: demo.brief.headline,
    highestRiskSeverity: highest,
    id: DEMO_ID,
    ministry_description: demo.brief.ministry_description,
    organization: {
      id: preview.organization.id,
      legal_name: preview.organization.legal_name,
      primary_focus: preview.organization.primary_focus,
    },
    published_at: null,
    recommendationLabel: demo.brief.recommendation_level,
    recommendation_level: demo.brief.recommendation_level,
    riskFlagCount: demo.risk_flags.length,
    saveTier: getSaveTier({
      recommendation: demo.brief.recommendation_level,
      risks: demo.brief.cautions,
      strengths: demo.brief.commendations,
    }),
    score: demo.score,
    slug: DEMONSTRATION_SLUG,
    voiceAlignment: null,
  };
}

/** Organisation fields safe to show in every perspective. */
export function publicOrganization(org: Organizations) {
  return {
    ein: org.ein,
    entityType: org.entity_type,
    legalName: org.legal_name,
    primaryFocus: org.primary_focus,
    state: org.state_of_incorporation,
    website: org.website_url,
    yearFounded: org.year_founded,
  };
}

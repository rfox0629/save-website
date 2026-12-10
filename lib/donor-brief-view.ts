import { getSaveTier, type SaveTier } from "@/lib/save-tier";
import type { DonorBrief, ExternalCheck } from "@/lib/supabase/types";

/**
 * What a donor reads about one assessment, built only from the SAVE Brief the
 * author wrote and an independent second reviewer approved (decision M-3,
 * review item N1).
 *
 * The AI reviewer summary (its executive summary, strengths, risks, category
 * confidences, follow-up questions and its own recommendation label) is a
 * staff triage aid. It never reaches a donor, directly or through the tier:
 * otherwise donors would read words no one approved. This module takes no
 * AI summary as input, so no donor view built from it can show one.
 *
 * Kept free of server-only imports so it can be unit tested.
 */

type ApprovedBriefFields = Pick<
  DonorBrief,
  "cautions" | "commendations" | "ministry_description" | "recommendation_level"
>;

export type DonorRelationalDiligence = {
  exception: string | null;
  met: boolean;
};

function nonEmpty(items: string[] | null | undefined) {
  return (items ?? []).filter((item) => item.trim());
}

/**
 * The tier a donor sees. Its inputs are the approved recommendation level,
 * the approved commendations and cautions, the Voice Alignment status the
 * Brief includes, and the in-person rule (decision B4), applied on every
 * donor view so the library, the Brief and the comparison agree.
 */
export function getDonorSaveTier({
  brief,
  relationalDiligence,
  voiceAlignmentStatus,
}: {
  brief: ApprovedBriefFields;
  relationalDiligence: DonorRelationalDiligence | null;
  voiceAlignmentStatus:
    | "aligned"
    | "insufficient_data"
    | "misaligned"
    | "partially_aligned"
    | null;
}): SaveTier {
  return getSaveTier({
    recommendation: brief.recommendation_level,
    // B4: with no relational-diligence record supplied the top tier stays
    // out of reach; a donor view never grants it on paperwork alone.
    relationalDiligence: relationalDiligence ?? { exception: null, met: false },
    risks: nonEmpty(brief.cautions),
    strengths: nonEmpty(brief.commendations),
    voiceAlignmentStatus,
  });
}

export type ApprovedBriefContent = {
  cautions: string[];
  commendations: string[];
  description: string | null;
  recommendation: string | null;
};

/** The approved Brief's own words, and nothing else. */
export function getApprovedBriefContent(
  brief: ApprovedBriefFields,
): ApprovedBriefContent {
  const description = brief.ministry_description?.trim() || null;

  return {
    cautions: nonEmpty(brief.cautions),
    commendations: nonEmpty(brief.commendations),
    description,
    recommendation: brief.recommendation_level ?? null,
  };
}

export type DonorExternalSignal = {
  label: string;
  status: string;
  summary: string;
};

/**
 * The checks a donor may see, in a fixed order, with what each one looks at.
 * The check's own summary is not shown: it is either a note for staff (for
 * example that a lookup needs a manual check) or AI-written text (the
 * reputation search), and neither is wording a second reviewer approved.
 */
const DONOR_SIGNAL_SOURCES = [
  {
    label: "IRS",
    source: "irs_teos",
    summary: "The ministry's tax-exempt status in the IRS record.",
  },
  {
    label: "Charity Navigator",
    source: "charity_navigator",
    summary: "The ministry's Charity Navigator rating.",
  },
  {
    label: "Website",
    source: "website",
    summary: "The ministry's public website.",
  },
  {
    label: "Reputation",
    source: "news_search",
    summary: "A search of public news and reputation sources.",
  },
] as const;

/** Plain words for the three results a check can reach. */
const DONOR_SIGNAL_STATUS: Record<string, string> = {
  fail: "Did not pass",
  flag: "Flagged for review",
  pass: "Passed",
};

/**
 * A lookup that did not complete records why in its raw result. It was not
 * run, so it says nothing about the ministry.
 */
const NOT_RUN_MARKERS = new Set(["manual_review", "not_configured"]);

function checkWasNotRun(check: ExternalCheck) {
  const raw =
    check.raw_result &&
    typeof check.raw_result === "object" &&
    !Array.isArray(check.raw_result)
      ? (check.raw_result as Record<string, unknown>)
      : null;

  return typeof raw?.status === "string" && NOT_RUN_MARKERS.has(raw.status);
}

/**
 * External Signals for a donor (review item N21): only checks that were run
 * and reached pass, flag or fail, in plain words. Never a raw status code
 * such as "NOT_CONFIGURED" and never a check's internal note.
 *
 * `checks` must be newest first: the latest check for each source is used.
 */
export function getDonorExternalSignals(
  checks: ExternalCheck[],
): DonorExternalSignal[] {
  return DONOR_SIGNAL_SOURCES.flatMap(({ label, source, summary }) => {
    const check = checks.find((item) => item.source === source);

    if (!check || checkWasNotRun(check)) {
      return [];
    }

    const status = DONOR_SIGNAL_STATUS[check.status];

    return status ? [{ label, status, summary }] : [];
  });
}

/**
 * The first `maxSentences` whole sentences of an approved text. A sentence is
 * never cut part-way (review item N22): if space is short, fewer sentences
 * are shown, never fewer words.
 */
export function getLeadingSentences(
  text: string | null | undefined,
  maxSentences: number,
) {
  if (!text?.trim()) {
    return null;
  }

  const normalized = text.replace(/\s+/g, " ").trim();
  const sentences = normalized.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [normalized];

  return sentences
    .slice(0, maxSentences)
    .map((sentence) => sentence.trim())
    .join(" ");
}

type CardScore = {
  doctrine_score: number | null;
  external_trust_score: number | null;
  financial_score: number | null;
  fruit_score: number | null;
  governance_score: number | null;
  leadership_score: number | null;
  total_score: number | null;
};

type CardVoiceAlignment = {
  alignment_insight: string;
  external_summary: { themes: string[] };
  internal_summary: { themes: string[] };
};

/**
 * One row of the donor library, as the browser receives it (review item
 * N24). Every field here is displayed; nothing else is sent. In particular no
 * AI reviewer summary, no application record, no full Voice Alignment
 * synthesis and no reviewer identity.
 */
export type PublishedBriefCard = {
  /** Approved cautions and commendations, each sentence in full (N22). */
  cautions: string[];
  commendations: string[];
  /** The opening sentences of the approved description, never cut mid-sentence. */
  executiveSummary: string | null;
  headline: string | null;
  highestRiskSeverity: "hard_stop" | "high" | "low" | "medium" | null;
  id: string;
  organization: { legal_name: string; primary_focus: string[] | null };
  recommendationLabel: string;
  reviewedAt: string | null;
  riskFlagCount: number;
  saveTier: SaveTier;
  score: CardScore | null;
  slug: string | null;
  voiceAlignment: {
    externalThemes: string[];
    /** The first sentence of the alignment insight, the only part shown. */
    insight: string | null;
    internalThemes: string[];
    status: "aligned" | "misaligned" | "partially_aligned";
  } | null;
};

export function buildPublishedBriefCard({
  brief,
  highestRiskSeverity,
  organization,
  relationalDiligence,
  riskFlagCount,
  score,
  scoreRecommendation,
  voiceAlignment,
}: {
  brief: ApprovedBriefFields &
    Pick<
      DonorBrief,
      "generated_at" | "headline" | "id" | "published_at" | "slug"
    >;
  highestRiskSeverity: PublishedBriefCard["highestRiskSeverity"];
  organization: PublishedBriefCard["organization"];
  relationalDiligence: DonorRelationalDiligence | null;
  riskFlagCount: number;
  score: CardScore | null;
  /** The score's own label, shown only when the Brief has no level. */
  scoreRecommendation: string;
  voiceAlignment: {
    status: "aligned" | "misaligned" | "partially_aligned";
    summary: CardVoiceAlignment;
  } | null;
}): PublishedBriefCard {
  const approved = getApprovedBriefContent(brief);

  return {
    cautions: approved.cautions,
    commendations: approved.commendations,
    executiveSummary: getLeadingSentences(approved.description, 2),
    headline: brief.headline,
    highestRiskSeverity,
    id: brief.id,
    organization: {
      legal_name: organization.legal_name,
      primary_focus: organization.primary_focus,
    },
    recommendationLabel: brief.recommendation_level ?? scoreRecommendation,
    reviewedAt: brief.published_at ?? brief.generated_at,
    riskFlagCount,
    saveTier: getDonorSaveTier({
      brief,
      relationalDiligence,
      voiceAlignmentStatus: voiceAlignment?.status ?? null,
    }),
    score: score
      ? {
          doctrine_score: score.doctrine_score,
          external_trust_score: score.external_trust_score,
          financial_score: score.financial_score,
          fruit_score: score.fruit_score,
          governance_score: score.governance_score,
          leadership_score: score.leadership_score,
          total_score: score.total_score,
        }
      : null,
    slug: brief.slug,
    voiceAlignment: voiceAlignment
      ? {
          externalThemes: nonEmpty(
            voiceAlignment.summary.external_summary.themes,
          ),
          insight: getLeadingSentences(
            voiceAlignment.summary.alignment_insight,
            1,
          ),
          internalThemes: nonEmpty(
            voiceAlignment.summary.internal_summary.themes,
          ),
          status: voiceAlignment.status,
        }
      : null,
  };
}

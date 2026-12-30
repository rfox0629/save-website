import {
  RECOMMENDATION_LEVELS,
  type RecommendationLevel,
} from "@/lib/brief-shared";

/**
 * SAVE's score thresholds (founder decision M-2, December 11, 2026). This is
 * the only place that turns a score into a recommendation level; every view
 * that bands a score uses it.
 *
 *   85 to 100        Strongly Recommended
 *   70 to below 85   Recommended
 *   55 to below 70   Recommended with Conditions
 *   below 55         Not Recommended
 *
 * A score informs the assessment; it never replaces the independent human
 * judgement recorded in an approved SAVE Brief. The level a reviewer gives may
 * differ from the score-indicated level only with a documented, independently
 * approved justification.
 *
 * Scores are whole numbers out of 100. A score is compared exactly as stored,
 * never rounded, so 84.9 would indicate "Recommended". A missing or
 * out-of-range score indicates no level at all, never "Not Recommended".
 */
export const SCORE_THRESHOLDS = {
  stronglyRecommended: 85,
  recommended: 70,
  recommendedWithConditions: 55,
} as const;

export const SCORE_MAX = 100;

/** The level the score alone indicates, or null when there is no valid score. */
export function scoreIndicatedLevel(
  score: number | null | undefined,
): RecommendationLevel | null {
  if (
    typeof score !== "number" ||
    !Number.isFinite(score) ||
    score < 0 ||
    score > SCORE_MAX
  ) {
    return null;
  }

  if (score >= SCORE_THRESHOLDS.stronglyRecommended) {
    return "Strongly Recommended";
  }

  if (score >= SCORE_THRESHOLDS.recommended) {
    return "Recommended";
  }

  if (score >= SCORE_THRESHOLDS.recommendedWithConditions) {
    return "Recommended with Conditions";
  }

  return "Not Recommended";
}

/**
 * Whether the Brief must explain its level (decision M-2): it differs from the
 * one the score indicates, no valid score indicates any, or a hard stop calls
 * for "Not Recommended". The database refuses the approval without it.
 */
export function needsJustification(
  level: string | null,
  basis: { hard_stop: boolean; indicated_level: string | null },
) {
  if (!basis.indicated_level) {
    return true;
  }

  return (
    level !== (basis.hard_stop ? "Not Recommended" : basis.indicated_level)
  );
}

/** The published bands, for the methodology and the home page legend. */
export const SCORE_BANDS: ReadonlyArray<{
  level: RecommendationLevel;
  range: string;
}> = [
  { level: "Strongly Recommended", range: "85–100" },
  { level: "Recommended", range: "70 to below 85" },
  { level: "Recommended with Conditions", range: "55 to below 70" },
  { level: "Not Recommended", range: "Below 55" },
];

export type ScoreTone = "sage" | "brass" | "clay" | "risk" | "neutral";

/** One colour per level, so every score display agrees with the bands. */
export function scoreTone(score: number | null | undefined): ScoreTone {
  switch (scoreIndicatedLevel(score)) {
    case "Strongly Recommended":
      return "sage";
    case "Recommended":
      return "brass";
    case "Recommended with Conditions":
      return "clay";
    case "Not Recommended":
      return "risk";
    default:
      return "neutral";
  }
}

/** The staff dashboard's score filter: one bucket per level. */
export const SCORE_RANGE_FILTERS = {
  strongly_recommended: "Strongly Recommended",
  recommended: "Recommended",
  recommended_with_conditions: "Recommended with Conditions",
  not_recommended: "Not Recommended",
} as const satisfies Record<string, RecommendationLevel>;

export function isRecommendationLevel(
  value: unknown,
): value is RecommendationLevel {
  return (
    typeof value === "string" &&
    (RECOMMENDATION_LEVELS as readonly string[]).includes(value)
  );
}

/**
 * What a reviewer may set when overriding one category's score.
 *
 * An override replaces the engine's figure for one category and moves the
 * composite, so it must stay inside the range the engine itself can produce:
 * a whole number from 0 to the category's maximum. Anything else would let a
 * typo (or a crafted request) carry a total past 100 or below 0, and with it
 * the donor-facing tier.
 *
 * The maxima are the engine's own (each `lib/scoring/categories/*` scorer
 * returns its `max`); `score-override.test.ts` fails if the two ever differ.
 */

export const OVERRIDE_CATEGORIES = [
  "leadership",
  "doctrine",
  "governance",
  "financial",
  "fruit",
  "external",
] as const;

export type OverrideCategory = (typeof OVERRIDE_CATEGORIES)[number];

export const CATEGORY_MAX_POINTS: Record<OverrideCategory, number> = {
  doctrine: 15,
  external: 10,
  financial: 20,
  fruit: 20,
  governance: 15,
  leadership: 20,
};

export function isOverrideCategory(value: unknown): value is OverrideCategory {
  return (
    typeof value === "string" &&
    (OVERRIDE_CATEGORIES as readonly string[]).includes(value)
  );
}

function toWholeNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value : null;
  }

  if (typeof value === "string" && /^\s*\d+\s*$/.test(value)) {
    return Number(value.trim());
  }

  return null;
}

/**
 * Returns the category and score to store, or throws with a message the
 * reviewer can act on.
 */
export function parseScoreOverride(input: {
  category: unknown;
  score: unknown;
}): { category: OverrideCategory; score: number } {
  if (!isOverrideCategory(input.category)) {
    throw new Error("Choose a score category to override.");
  }

  const max = CATEGORY_MAX_POINTS[input.category];
  const score = toWholeNumber(input.score);

  if (score === null || score < 0 || score > max) {
    throw new Error(
      `The ${input.category} score must be a whole number from 0 to ${max}.`,
    );
  }

  return { category: input.category, score };
}

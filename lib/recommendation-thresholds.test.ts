import { describe, expect, it } from "vitest";

import { RECOMMENDATION_LEVELS } from "@/lib/brief-shared";
import {
  SCORE_BANDS,
  SCORE_RANGE_FILTERS,
  isRecommendationLevel,
  scoreIndicatedLevel,
  scoreTone,
} from "@/lib/recommendation-thresholds";

describe("score thresholds (decision M-2)", () => {
  it.each([
    [100, "Strongly Recommended"],
    [85, "Strongly Recommended"],
    [84.9, "Recommended"],
    [84, "Recommended"],
    [70, "Recommended"],
    [69, "Recommended with Conditions"],
    [55, "Recommended with Conditions"],
    [54, "Not Recommended"],
    [0, "Not Recommended"],
  ])("%s indicates %s", (score, level) => {
    expect(scoreIndicatedLevel(score)).toBe(level);
  });

  it("indicates nothing for a missing or invalid score, never Not Recommended", () => {
    for (const score of [null, undefined, Number.NaN, -1, 101, Infinity]) {
      expect(scoreIndicatedLevel(score)).toBeNull();
      expect(scoreTone(score)).toBe("neutral");
    }
  });

  it("never rounds a score up into a higher band", () => {
    expect(scoreIndicatedLevel(84.99)).toBe("Recommended");
    expect(scoreIndicatedLevel(69.99)).toBe("Recommended with Conditions");
    expect(scoreIndicatedLevel(54.99)).toBe("Not Recommended");
  });

  it("uses the same four levels as the Brief, in order", () => {
    expect(SCORE_BANDS.map((band) => band.level)).toEqual([
      ...RECOMMENDATION_LEVELS,
    ]);
    expect(Object.values(SCORE_RANGE_FILTERS)).toEqual([
      ...RECOMMENDATION_LEVELS,
    ]);
  });

  it("gives each level its own tone", () => {
    expect([85, 70, 55, 54].map(scoreTone)).toEqual([
      "sage",
      "brass",
      "clay",
      "risk",
    ]);
  });

  it("recognises only the four levels", () => {
    expect(isRecommendationLevel("Recommended with Conditions")).toBe(true);
    expect(isRecommendationLevel("Conditional")).toBe(false);
    expect(isRecommendationLevel("recommended")).toBe(false);
    expect(isRecommendationLevel(null)).toBe(false);
  });
});

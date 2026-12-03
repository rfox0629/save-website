import { describe, expect, it } from "vitest";

import { scoreDoctrine } from "@/lib/scoring/categories/doctrine";
import { scoreExternal } from "@/lib/scoring/categories/external";
import { scoreFinancial } from "@/lib/scoring/categories/financial";
import { scoreFruit } from "@/lib/scoring/categories/fruit";
import { scoreGovernance } from "@/lib/scoring/categories/governance";
import { scoreLeadership } from "@/lib/scoring/categories/leadership";
import type { NormalizedInquiry, NormalizedVetting } from "@/lib/scoring/types";

import {
  CATEGORY_MAX_POINTS,
  OVERRIDE_CATEGORIES,
  parseScoreOverride,
} from "./score-override";

describe("parseScoreOverride", () => {
  it.each(OVERRIDE_CATEGORIES)(
    "accepts every whole number from 0 to the %s maximum",
    (category) => {
      const max = CATEGORY_MAX_POINTS[category];

      for (let score = 0; score <= max; score += 1) {
        expect(parseScoreOverride({ category, score })).toEqual({
          category,
          score,
        });
      }
    },
  );

  it.each(OVERRIDE_CATEGORIES)(
    "refuses a %s score above its maximum",
    (category) => {
      const max = CATEGORY_MAX_POINTS[category];

      expect(() => parseScoreOverride({ category, score: max + 1 })).toThrow(
        `whole number from 0 to ${max}`,
      );
      expect(() => parseScoreOverride({ category, score: 999 })).toThrow();
    },
  );

  it.each([
    ["a negative score", -1],
    ["a fraction", 7.5],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["an empty string", ""],
    ["a word", "ten"],
    ["exponent notation", "1e1"],
    ["a negative string", "-3"],
    ["a decimal string", "4.5"],
    ["null", null],
    ["nothing", undefined],
    ["an object", { valueOf: (): number => 5 }],
  ])("refuses %s", (_label, score) => {
    expect(() => parseScoreOverride({ category: "governance", score })).toThrow(
      "The governance score must be a whole number from 0 to 15.",
    );
  });

  it("accepts a whole number sent as text, as a form posts it", () => {
    expect(parseScoreOverride({ category: "fruit", score: " 12 " })).toEqual({
      category: "fruit",
      score: 12,
    });
  });

  it("refuses a category that does not exist", () => {
    expect(() => parseScoreOverride({ category: "total", score: 5 })).toThrow(
      "Choose a score category to override.",
    );
    expect(() =>
      parseScoreOverride({ category: "__proto__", score: 5 }),
    ).toThrow("Choose a score category to override.");
    expect(() =>
      parseScoreOverride({ category: undefined, score: 5 }),
    ).toThrow();
  });
});

describe("the override maxima are the engine's own", () => {
  // The maxima do not depend on the answers, so empty input is enough.
  const vetting = { references: [] } as unknown as NormalizedVetting;
  const inquiry = {} as NormalizedInquiry;

  it.each([
    ["leadership", () => scoreLeadership(vetting)],
    ["doctrine", () => scoreDoctrine(vetting, inquiry)],
    ["governance", () => scoreGovernance(vetting)],
    ["financial", () => scoreFinancial(vetting, inquiry)],
    ["fruit", () => scoreFruit(vetting)],
    ["external", () => scoreExternal(vetting, [])],
  ] as const)("%s", (category, score) => {
    expect(CATEGORY_MAX_POINTS[category]).toBe(score().max);
  });

  it("sum to the engine's 100-point scale", () => {
    const total = Object.values(CATEGORY_MAX_POINTS).reduce(
      (sum, max) => sum + max,
      0,
    );

    expect(total).toBe(100);
  });
});

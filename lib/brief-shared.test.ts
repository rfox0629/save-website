import { describe, expect, it } from "vitest";

import type { BriefWording } from "@/lib/brief-document-inputs";
import {
  getBriefChanges,
  getBriefRationale,
  mergeBriefWording,
  RECOMMENDATION_LEVELS,
  toBriefFormData,
  toBriefWording,
} from "@/lib/brief-shared";

/** All wording here is a fictional E2E fixture. */
const base: BriefWording = {
  cautions: ["E2E caution."],
  commendations: ["E2E commendation."],
  headline: "E2E headline",
  include_voice_alignment: false,
  ministry_description: "E2E description.",
  rationale: null,
  recommendation_level: "Recommended",
  voice_alignment_statement: null,
};

describe("getBriefRationale", () => {
  it("never splices a caution into the recommendation sentence", () => {
    const caution =
      "The ministry's financial statements have not been independently reviewed.";

    for (const level of RECOMMENDATION_LEVELS) {
      const rationale = getBriefRationale(level, [caution]);

      expect(rationale).not.toContain(caution);
      expect(rationale).not.toMatch(/around the ministry's/i);
    }
  });

  it("refers donors to the noted considerations when there are cautions", () => {
    expect(
      getBriefRationale("Recommended with Conditions", ["Any caution."]),
    ).toContain("the considerations noted in this Brief");
  });
});

describe("the Brief's wording", () => {
  it("starts with no level chosen (decision M-2)", () => {
    expect(toBriefFormData(null).recommendation_level).toBeNull();
  });

  it("opens every stored caution and saves them all again", () => {
    const cautions = ["One.", "Two.", "Three.", "Four."];
    const form = toBriefFormData({ ...base, cautions });

    expect(form.cautions).toEqual(cautions);
    expect(toBriefWording(form).cautions).toEqual(cautions);
  });

  it("does not call an untouched Brief changed", () => {
    expect(
      getBriefChanges(base, toBriefWording(toBriefFormData(base))),
    ).toEqual([]);
    expect(
      getBriefChanges(base, { ...base, cautions: ["E2E caution.", "  "] }),
    ).toEqual([]);
  });

  it("names every field that changed", () => {
    expect(
      getBriefChanges(base, {
        ...base,
        cautions: [],
        rationale: "E2E reasons.",
        recommendation_level: "Not Recommended",
      }),
    ).toEqual(["cautions", "recommendation_level", "rationale"]);
  });
});

describe("two people editing one Brief", () => {
  it("takes over what only the colleague changed, and keeps this person's text", () => {
    const merged = mergeBriefWording({
      base,
      mine: { ...base, headline: "E2E: mine" },
      saved: { ...base, cautions: ["E2E: theirs."] },
    });

    expect(merged).toEqual({
      adopted: ["cautions"],
      conflicts: [],
      wording: { ...base, cautions: ["E2E: theirs."], headline: "E2E: mine" },
    });
  });

  it("keeps this person's text where both changed a field, and names it", () => {
    const merged = mergeBriefWording({
      base,
      mine: { ...base, headline: "E2E: mine", rationale: "E2E: both agree." },
      saved: {
        ...base,
        headline: "E2E: theirs",
        rationale: "E2E: both agree.",
      },
    });

    expect(merged.conflicts).toEqual(["headline"]);
    expect(merged.adopted).toEqual([]);
    expect(merged.wording.headline).toBe("E2E: mine");
  });

  it("treats two first drafts the same way", () => {
    const merged = mergeBriefWording({
      base: null,
      mine: { ...base, commendations: null },
      saved: { ...base, headline: "E2E: theirs" },
    });

    expect(merged.adopted).toEqual(["commendations"]);
    expect(merged.conflicts).toEqual(["headline"]);
  });
});

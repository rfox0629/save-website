import { describe, expect, it } from "vitest";

import { getBriefRationale, RECOMMENDATION_LEVELS } from "@/lib/brief-shared";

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

import { describe, expect, it } from "vitest";

import { scoreIrsVerification } from "@/lib/scoring/categories/external";
import { newFlagsOnly, PIPELINE_MOVABLE_STATUSES } from "@/lib/scoring/rerun";

describe("re-running evaluation", () => {
  it("never lets the pipeline move a decided application", () => {
    for (const decided of ["approved", "declined", "inquiry_rejected"]) {
      expect(PIPELINE_MOVABLE_STATUSES).not.toContain(decided);
    }
    expect(PIPELINE_MOVABLE_STATUSES).toContain("vetting_submitted");
  });

  it("files a flag only once per application", () => {
    const flags = [
      { flag_code: "family_on_board" },
      { flag_code: "recent_deficit" },
      { flag_code: "recent_deficit" },
    ];

    expect(newFlagsOnly(flags, ["family_on_board"])).toEqual([
      { flag_code: "recent_deficit" },
    ]);
    expect(newFlagsOnly(flags, [])).toHaveLength(2);
  });

  it("reads the newest IRS check when checks are ordered newest first", () => {
    // The engine now loads checks ordered by checked_at descending.
    const newestFirst = [
      { source: "irs_teos", status: "flag" },
      { source: "irs_teos", status: "pass" },
    ];

    expect(scoreIrsVerification(newestFirst).points).toBe(0);
  });
});

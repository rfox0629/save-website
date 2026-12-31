import { describe, expect, it } from "vitest";

import { SAVE_DECISION_LABEL, toDecisionNoticeEmail } from "@/lib/decision-shared";

describe("SAVE's decision", () => {
  it("never calls a completed assessment approved: it can be Not Recommended", () => {
    expect(SAVE_DECISION_LABEL).toEqual({
      approved: "Assessment completed",
      declined: "Application declined",
    });
  });

  it("is announced by email without saying what it is", () => {
    const link = toDecisionNoticeEmail(["a@example.test", "b&c@example.test"]);

    expect(link).toMatch(/^mailto:a%40example\.test,b%26c%40example\.test\?subject=/);
    expect(decodeURIComponent(link)).toContain("sign in to your ministry portal");
    expect(decodeURIComponent(link)).not.toMatch(/declin|not recommended|reason/i);
  });
});

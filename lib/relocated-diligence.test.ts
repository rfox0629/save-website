import { describe, expect, it } from "vitest";

import {
  getRelocatedDiligence,
  RELOCATED_QUESTIONS,
  relocatedQuestionSection,
} from "@/lib/relocated-diligence";

/**
 * Four questions left the Complete Application (M-8) but stay in the
 * assessment: a reviewer answers each and the answer is kept with its author.
 */

const [fundingReduction, threeYearPlan] = RELOCATED_QUESTIONS;

function note(section: string | null, text: string, created_at: string) {
  return {
    created_at,
    note: text,
    reviewer_actor_name: "E2E Reviewer",
    section,
  };
}

describe("getRelocatedDiligence", () => {
  it("lists every question as unanswered until a reviewer records one", () => {
    const items = getRelocatedDiligence(
      [note("Governance", "E2E fixture: unrelated.", "2026-12-01")],
      [],
    );

    expect(items.map(({ question }) => question.key)).toEqual([
      "funding_reduction",
      "three_year_plan",
      "compensation_benchmark",
      "non_cash_gifts",
    ]);
    expect(items.every(({ answer }) => answer === null)).toBe(true);
  });

  it("shows the newest answer to the question it was recorded under", () => {
    const section = relocatedQuestionSection(fundingReduction);
    const items = getRelocatedDiligence(
      [
        note(section, "E2E fixture: first answer.", "2026-12-01T09:00:00Z"),
        note(section, "E2E fixture: corrected answer.", "2026-12-02T09:00:00Z"),
      ],
      [],
    );

    expect(items[0]!.answer?.note).toBe("E2E fixture: corrected answer.");
    expect(items.slice(1).every(({ answer }) => answer === null)).toBe(true);
  });

  it.each(["strategic_plan", "Strategic Plan"])(
    "notices the document sent as %s",
    (document_type) => {
      const received = getRelocatedDiligence([], [{ document_type }])
        .filter(({ documentReceived }) => documentReceived)
        .map(({ question }) => question);

      expect(received).toEqual([threeYearPlan]);
    },
  );
});

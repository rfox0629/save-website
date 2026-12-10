import { describe, expect, it } from "vitest";

import {
  buildPublishedBriefCard,
  getDonorExternalSignals,
  getDonorSaveTier,
  getLeadingSentences,
} from "@/lib/donor-brief-view";
import type { DonorBrief, ExternalCheck } from "@/lib/supabase/types";

/**
 * What donors read is the approved SAVE Brief and nothing else (decision M-3,
 * review items N1, N21, N22 and N24). All data here is an E2E-style fixture.
 */

function check(
  source: string,
  status: string,
  summary: string,
  raw: Record<string, unknown> = {},
): ExternalCheck {
  return {
    application_id: "app-1",
    checked_actor_email: "reviewer@example.test",
    checked_actor_id: "reviewer-1",
    checked_actor_name: "E2E Reviewer",
    checked_at: "2026-12-01T00:00:00Z",
    checked_by: "reviewer-1",
    id: `check-${source}`,
    raw_result: raw,
    score_impact: null,
    source,
    status,
    summary,
  } as ExternalCheck;
}

const STAFF_NOTE =
  "Charity Navigator API not connected yet. Manual reviewer check required.";

describe("External Signals for donors (N21)", () => {
  it("leaves out a lookup that was not run, and never shows a raw code or a staff note", () => {
    const signals = getDonorExternalSignals([
      check("charity_navigator", "not_applicable", STAFF_NOTE, {
        note: STAFF_NOTE,
        status: "not_configured",
      }),
      check("irs_teos", "pass", "IRS record found for E2E Ministry."),
    ]);
    const text = JSON.stringify(signals);

    expect(signals.map((signal) => signal.label)).toEqual(["IRS"]);
    expect(text).not.toMatch(/not_configured|NOT_CONFIGURED|not_applicable/i);
    expect(text).not.toContain("Manual reviewer check");
  });

  it("leaves out a lookup that failed and was marked for a manual check", () => {
    const signals = getDonorExternalSignals([
      check(
        "charity_navigator",
        "flag",
        "Charity Navigator lookup failed. Manual reviewer check required.",
        { status: "manual_review" },
      ),
    ]);

    expect(signals).toEqual([]);
  });

  it("says pass, flag and fail in plain words, with no check summary", () => {
    const signals = getDonorExternalSignals([
      check("irs_teos", "pass", "internal summary one"),
      check("website", "flag", "internal summary two"),
      check("news_search", "fail", "AI-written concern summary (fixture)"),
    ]);

    expect(signals.map(({ label, status }) => [label, status])).toEqual([
      ["IRS", "Passed"],
      ["Website", "Flagged for review"],
      ["Reputation", "Did not pass"],
    ]);
    expect(JSON.stringify(signals)).not.toMatch(/internal summary|AI-written/);
  });

  it("shows nothing for a status that is not pass, flag or fail", () => {
    expect(
      getDonorExternalSignals([check("website", "pending_manual", "x")]),
    ).toEqual([]);
  });
});

describe("the donor tier (M-3)", () => {
  const brief = {
    cautions: [],
    commendations: ["E2E: consistent leadership character."],
    ministry_description: "E2E fixture description.",
    recommendation_level: "Strongly Recommended",
  };

  it("applies the in-person rule (B4) when no diligence record is given", () => {
    expect(
      getDonorSaveTier({
        brief,
        relationalDiligence: null,
        voiceAlignmentStatus: "aligned",
      }),
    ).toBe("Strong and worth knowing");
    expect(
      getDonorSaveTier({
        brief,
        relationalDiligence: { exception: null, met: true },
        voiceAlignmentStatus: "aligned",
      }),
    ).toBe("Ready for partnership");
  });

  it("comes from the approved recommendation level", () => {
    expect(
      getDonorSaveTier({
        brief: { ...brief, recommendation_level: "Not Recommended" },
        relationalDiligence: { exception: null, met: true },
        voiceAlignmentStatus: "aligned",
      }),
    ).toBe("Not ready");
  });
});

describe("whole sentences (N22)", () => {
  it("never cuts a sentence part-way", () => {
    const text =
      "E2E: first sentence, with a clause; and more. Second sentence here. Third.";

    expect(getLeadingSentences(text, 2)).toBe(
      "E2E: first sentence, with a clause; and more. Second sentence here.",
    );
    expect(getLeadingSentences("No closing stop", 1)).toBe("No closing stop");
    expect(getLeadingSentences("  ", 1)).toBeNull();
  });
});

describe("the donor library card (N1, N22, N24)", () => {
  // A whole donor_briefs row, with the reviewer identities and notes a card
  // must never carry.
  const row = {
    application_id: "app-1",
    approved_at: "2026-12-02T00:00:00Z",
    approved_by: "reviewer-2",
    cautions: [
      "E2E: the board is small; two of its three members are related.",
      "",
    ],
    commendations: ["E2E: consistent leadership character, seen in person."],
    generated_at: "2026-12-01T00:00:00Z",
    generated_by: "author-1",
    headline: "E2E fixture brief",
    id: "brief-1",
    include_voice_alignment: true,
    ministry_description:
      "E2E fixture: trains volunteers. Runs groups weekly. Third sentence.",
    published: true,
    published_at: "2026-12-03T00:00:00Z",
    recommendation_level: "Recommended",
    review_note: "E2E internal review note",
    reviewed_actor_email: "reviewer@example.test",
    slug: "e2e-fixture",
  } as unknown as DonorBrief;

  const card = buildPublishedBriefCard({
    brief: row,
    highestRiskSeverity: null,
    organization: {
      // An organisation row may carry SAVE's internal notes: never copied.
      internal_notes: "E2E internal organisation note",
      legal_name: "E2E Ministry",
      primary_focus: ["Discipleship"],
    } as unknown as { legal_name: string; primary_focus: string[] },
    relationalDiligence: { exception: null, met: true },
    riskFlagCount: 0,
    score: null,
    scoreRecommendation: "Not scored",
    voiceAlignment: {
      status: "aligned",
      summary: {
        alignment_insight: "E2E: both groups agree. A second sentence.",
        external_summary: { themes: ["Faithful presence (fixture)"] },
        internal_summary: { themes: ["Servant leadership (fixture)"] },
        // Parts of the synthesis the card does not show.
        concerns: ["E2E hidden concern"],
        follow_up_questions: ["E2E hidden follow-up question"],
      } as never,
    },
  });
  const serialised = JSON.stringify(card);

  it("carries the approved sentences in full", () => {
    expect(card.commendations).toEqual([
      "E2E: consistent leadership character, seen in person.",
    ]);
    expect(card.cautions).toEqual([
      "E2E: the board is small; two of its three members are related.",
    ]);
    expect(card.executiveSummary).toBe(
      "E2E fixture: trains volunteers. Runs groups weekly.",
    );
    expect(card.recommendationLabel).toBe("Recommended");
  });

  it("sends only what the card displays", () => {
    for (const hidden of [
      "reviewer@example.test",
      "E2E internal review note",
      "E2E internal organisation note",
      "E2E hidden concern",
      "E2E hidden follow-up question",
      "A second sentence",
      "reviewer-2",
      "author-1",
      "app-1",
    ]) {
      expect(serialised, hidden).not.toContain(hidden);
    }

    expect(Object.keys(card).sort()).toEqual([
      "cautions",
      "commendations",
      "executiveSummary",
      "headline",
      "highestRiskSeverity",
      "id",
      "organization",
      "recommendationLabel",
      "reviewedAt",
      "riskFlagCount",
      "saveTier",
      "score",
      "slug",
      "voiceAlignment",
    ]);
    expect(card.voiceAlignment).toEqual({
      externalThemes: ["Faithful presence (fixture)"],
      insight: "E2E: both groups agree.",
      internalThemes: ["Servant leadership (fixture)"],
      status: "aligned",
    });
  });
});

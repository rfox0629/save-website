import { describe, expect, it } from "vitest";

import { hashBriefDocument } from "@/lib/brief-document-hash";
import {
  ABOUT_THIS_BRIEF,
  buildDonorBriefDocument,
  buildPublicBriefSummary,
  buildPublishedBriefCard,
  getDonorCheckRows,
  getLeadingSentences,
  hasPotentialConcern,
  NOT_PERFORMED_SENTENCE,
  parseDonorBriefDocument,
  stableStringify,
  type BriefDocumentContent,
  type BriefDocumentContext,
} from "@/lib/donor-brief-view";

/**
 * One SAVE Brief (F-4), its four external checks (F-5) and the library card
 * (F-6). All data here is a fictional E2E fixture.
 */

type Check = BriefDocumentContext["checks"][number];

function check(
  source: string,
  status: string,
  raw_status: string | null = null,
  checked_at = "2026-12-01T00:00:00Z",
): Check {
  return {
    checked_at,
    raw_status,
    recorded_by_reviewer: false,
    source,
    status,
  };
}

const context: BriefDocumentContext = {
  checks: [
    check("irs_teos", "pass"),
    check("website", "pass", null, "2026-11-15T00:00:00Z"),
  ],
  diligence: [{ done: true, label: "Documents reviewed" }],
  organization: {
    focus: ["Discipleship"],
    founded: 2010,
    location: "Springfield, IL",
    name: "E2E Fixture Ministry",
  },
};

const content: BriefDocumentContent = {
  cautions: ["E2E: the board is small (fixture)."],
  commendations: ["  E2E: consistent leadership (fixture).  ", ""],
  generated_at: "2026-12-03T10:00:00Z",
  headline: "E2E fixture headline",
  include_voice_alignment: true,
  ministry_description:
    "E2E fixture: trains volunteers. Runs groups weekly. Serves families.",
  rationale: null,
  recommendation_level: "Recommended",
  voice_alignment_statement: "E2E: both groups describe the same ministry.",
};

describe("the external checks (F-5)", () => {
  it("always lists the same four checks in a fixed order", () => {
    const rows = getDonorCheckRows([]);

    expect(rows.map((row) => row.label)).toEqual([
      "IRS",
      "Charity Navigator",
      "Website",
      "Public reports",
    ]);
    for (const row of rows) {
      expect(row.result).toBe("Not performed");
      expect(row.sentence).toBe(NOT_PERFORMED_SENTENCE);
    }
  });

  it("states pass, flag and fail in fixed sentences, never a check's own summary", () => {
    const rows = getDonorCheckRows([
      check("irs_teos", "fail"),
      check("charity_navigator", "not_applicable"),
      check("website", "flag"),
      check("news_search", "pass"),
    ]);

    expect(rows.map((row) => row.result)).toEqual([
      "Potential concern",
      "No findings",
      "Potential concern",
      "No findings",
    ]);
    expect(rows[1].sentence).toBe(
      "Not rated by Charity Navigator. Most smaller ministries are not rated.",
    );
    expect(hasPotentialConcern(rows)).toBe(true);
  });

  it("calls a lookup that did not run Not performed, never No findings", () => {
    const rows = getDonorCheckRows([
      check("charity_navigator", "not_applicable", "not_configured"),
      check("website", "flag", "manual_review"),
      check("news_search", "not_applicable"),
      check("irs_teos", "pending"),
    ]);
    const text = JSON.stringify(rows);

    expect(rows.every((row) => row.result === "Not performed")).toBe(true);
    expect(text).not.toMatch(/not_configured|manual_review|not_applicable/);
    expect(hasPotentialConcern(rows)).toBe(false);
  });

  it("counts a check a reviewer made by hand, whatever the lookup said", () => {
    const [, , website] = getDonorCheckRows([
      {
        ...check("website", "pass", "manual_review"),
        recorded_by_reviewer: true,
      },
    ]);

    expect(website.result).toBe("Verified");
  });

  it("credits a public search to AI only while the result is the automated one", () => {
    const publicReports = (status: string, recorded_by_reviewer: boolean) =>
      getDonorCheckRows([
        { ...check("news_search", status), recorded_by_reviewer },
      ])[3].sentence;

    for (const status of ["pass", "flag"]) {
      expect(publicReports(status, false)).toMatch(/^An AI-assisted /);
      expect(publicReports(status, true)).toMatch(/^A (public )?search /);
    }
  });

  it("uses the newest check for each source", () => {
    const rows = getDonorCheckRows([
      check("website", "pass"),
      check("website", "flag"),
    ]);

    expect(rows[2].result).toBe("Verified");
  });
});

describe("the Brief document (F-4)", () => {
  it("holds the author's words, trimmed, with the fixed About text", () => {
    const document = buildDonorBriefDocument(context, content);

    expect(document.commendations).toEqual([
      "E2E: consistent leadership (fixture).",
    ]);
    expect(document.voiceAlignment).toBe(
      "E2E: both groups describe the same ministry.",
    );
    expect(document.about).toBe(ABOUT_THIS_BRIEF);
    expect(document.about).toBe(
      "Written by one SAVE reviewer and independently approved by a second. A Brief reflects what SAVE found as of the date above; it is guidance for donors, not a guarantee.",
    );
    expect(document.assessedOn).toBe("December 2026");
    expect(document.externalChecks.asOf).toBe("December 2026");
  });

  it("gives the author's reasons for the level, or a fixed sentence", () => {
    const rationale = (value: string | null) =>
      buildDonorBriefDocument(context, { ...content, rationale: value })
        .recommendation.rationale;

    expect(rationale(" E2E: the new board is six months old (fixture). ")).toBe(
      "E2E: the new board is six months old (fixture).",
    );
    expect(rationale(null)).toBe(rationale("  "));
    expect(rationale(null)).toMatch(/^This ministry demonstrates/);
  });

  it("shows no Voice Alignment unless it is included and written", () => {
    expect(
      buildDonorBriefDocument(context, {
        ...content,
        include_voice_alignment: false,
      }).voiceAlignment,
    ).toBeNull();
    expect(
      buildDonorBriefDocument(context, {
        ...content,
        voice_alignment_statement: "   ",
      }).voiceAlignment,
    ).toBeNull();
  });

  it("never carries the AI synthesis or a raw check status", () => {
    const text = stableStringify(buildDonorBriefDocument(context, content));

    expect(text).not.toMatch(/flagged|pass"|not_configured|raw_result/);
  });

  it("hashes the same document the same way, whatever its key order", () => {
    const document = buildDonorBriefDocument(context, content);
    const reordered = JSON.parse(
      JSON.stringify(Object.fromEntries(Object.entries(document).reverse())),
    );

    expect(hashBriefDocument(reordered)).toBe(hashBriefDocument(document));
    expect(hashBriefDocument(document)).toMatch(/^[0-9a-f]{64}$/);
    expect(
      hashBriefDocument(
        buildDonorBriefDocument(context, {
          ...content,
          cautions: ["E2E: a different caution (fixture)."],
        }),
      ),
    ).not.toBe(hashBriefDocument(document));
  });

  it("reads a stored snapshot back, and refuses anything that is not one", () => {
    const document = buildDonorBriefDocument(context, content);

    expect(
      parseDonorBriefDocument(JSON.parse(JSON.stringify(document))),
    ).toEqual(document);
    expect(parseDonorBriefDocument(null)).toBeNull();
    expect(parseDonorBriefDocument({ schemaVersion: 2 })).toBeNull();
    expect(parseDonorBriefDocument([])).toBeNull();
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

const validity = {
  assessedOn: "2026-12-10",
  nextReviewOn: "2027-12-10",
  status: "current" as const,
};

describe("the public summary (M-12)", () => {
  const document = buildDonorBriefDocument(context, {
    ...content,
    cautions: ["E2E first caution.", "E2E second caution."],
  });
  const summary = buildPublicBriefSummary({
    document,
    slug: "e2e-fixture",
    validity,
  });

  it("counts the areas for donor awareness, with the first in full", () => {
    expect(summary.cautions).toEqual({ count: 2, first: "E2E first caution." });
  });

  it("holds nothing that only the full Brief shows", () => {
    const text = JSON.stringify(summary);

    expect(text).not.toContain("E2E second caution.");
    expect(text).not.toContain(document.voiceAlignment ?? "no statement");
    for (const row of document.externalChecks.rows) {
      expect(text).not.toContain(row.sentence);
    }
    expect(summary).not.toHaveProperty("diligence");
    expect(summary).not.toHaveProperty("externalChecks");
  });
});

describe("the donor library card (F-6)", () => {
  it("sends only what the card displays", () => {
    const card = buildPublishedBriefCard({
      document: buildDonorBriefDocument(context, content),
      slug: "e2e-fixture",
      validity,
    });

    expect(Object.keys(card).sort()).toEqual([
      "focus",
      "location",
      "name",
      "recommendation",
      "slug",
      "summary",
      "validity",
    ]);
    expect(card.summary).toBe("E2E fixture: trains volunteers.");
    expect(JSON.stringify(card)).not.toMatch(
      /flag|score|board is small|both groups|tier/i,
    );
  });
});

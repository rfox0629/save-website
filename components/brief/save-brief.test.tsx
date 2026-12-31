// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SaveBrief } from "@/components/brief/save-brief";
import { buildDonorBriefDocument } from "@/lib/donor-brief-view";

/**
 * The one SAVE Brief layout (F-4) with its external checks (F-5). All data is
 * a fictional E2E fixture.
 */

const document = buildDonorBriefDocument(
  {
    checks: [
      {
        checked_at: "2026-11-20T00:00:00Z",
        raw_status: null,
        recorded_by_reviewer: false,
        source: "irs_teos",
        status: "pass",
      },
    ],
    diligence: [{ done: true, label: "Documents reviewed" }],
    organization: {
      focus: ["Discipleship"],
      founded: 2010,
      location: "Springfield, IL",
      name: "E2E Fixture Ministry",
    },
  },
  {
    cautions: ["E2E caution (fixture)."],
    commendations: ["E2E commendation (fixture)."],
    generated_at: "2026-12-03T00:00:00Z",
    headline: null,
    include_voice_alignment: true,
    ministry_description: "E2E fixture summary.",
    rationale: "E2E rationale (fixture).",
    recommendation_level: "Recommended",
    voice_alignment_statement: "E2E Voice Alignment statement (fixture).",
  },
);

describe("SaveBrief", () => {
  it("renders the sections in the approved order", () => {
    const html = renderToStaticMarkup(<SaveBrief document={document} />);
    const order = [
      "E2E Fixture Ministry",
      "Recommendation",
      "Ministry summary",
      "What we found commendable",
      "Areas for donor awareness",
      "Voice Alignment",
      "External checks",
      "Diligence on record",
      "About this Brief",
    ].map((heading) => html.indexOf(heading));

    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("shows the four checks, their date and the No findings note", () => {
    const html = renderToStaticMarkup(<SaveBrief document={document} />);

    expect(html).toContain(
      "What SAVE checked in public records, as of November 2026",
    );
    for (const label of [
      "IRS",
      "Charity Navigator",
      "Website",
      "Public reports",
    ]) {
      expect(html).toContain(label);
    }
    expect(html.match(/data-check-result=/g)).toHaveLength(4);
    expect(html).toContain(
      "“No findings” means SAVE&#x27;s search found nothing to report. It does not guarantee the absence of risk.",
    );
  });

  it("dates the assessment by SAVE's decision (M-5)", () => {
    const show = (status: "current" | "review_due") =>
      renderToStaticMarkup(
        <SaveBrief
          document={document}
          validity={{
            assessedOn: "2026-12-10",
            nextReviewOn: "2027-12-10",
            status,
          }}
        />,
      );

    expect(show("current")).toContain("December 10, 2026");
    expect(show("current")).toContain("December 10, 2027");
    expect(show("current")).toContain("Current");
    expect(show("current")).not.toContain("due for review");
    expect(show("review_due")).toContain("Review due");
    expect(show("review_due")).toContain("is due for review");
    // Before a decision there is no date to show, and none is invented.
    expect(renderToStaticMarkup(<SaveBrief document={document} />)).toContain(
      "The date of SAVE&#x27;s decision",
    );
  });

  it("shows the author's reasons with the recommendation", () => {
    expect(renderToStaticMarkup(<SaveBrief document={document} />)).toContain(
      "E2E rationale (fixture).",
    );
  });

  it("is not marked as a draft unless asked", () => {
    expect(
      renderToStaticMarkup(<SaveBrief document={document} />),
    ).not.toContain("DRAFT");
    expect(
      renderToStaticMarkup(<SaveBrief document={document} draft />),
    ).toContain("DRAFT — not approved");
  });

  it("shows nothing for donors that the document does not hold", () => {
    const html = renderToStaticMarkup(<SaveBrief document={document} />);

    expect(html).not.toMatch(/flagged|score|not_configured/i);
  });
});

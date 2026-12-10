// @vitest-environment node
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { SaveBriefV1 } from "@/components/brief/save-brief-v1";
import type {
  DonorBrief,
  ExternalCheck,
  Organizations,
} from "@/lib/supabase/types";

// The Brief once parsed the AI summary itself, through a server-only module.
vi.mock("server-only", () => ({}));

/**
 * The Brief donors read, and its PDF export, show the approved Brief only
 * (decision M-3, review items N1 and N21). Every value is a labelled fixture.
 */

// The AI reviewer summary, with text that appears nowhere in the approved Brief.
const AI_SUMMARY = {
  executive_summary: "AI-ONLY executive summary (fixture).",
  top_strengths: ["AI-ONLY strength (fixture)"],
  top_risks: ["AI-ONLY risk (fixture)"],
  leadership_integrity: { assessment: "AI-ONLY leadership", confidence: "low" },
  doctrine: { assessment: "AI-ONLY doctrine", confidence: "low" },
  governance: { assessment: "AI-ONLY governance", confidence: "low" },
  financial_stewardship: { assessment: "AI-ONLY finance", confidence: "low" },
  fruit: { assessment: "AI-ONLY fruit", confidence: "low" },
  follow_up_questions: ["AI-ONLY follow-up question (fixture)?"],
  recommendation: "hold",
};

const brief = {
  application_id: "app-1",
  cautions: ["E2E: the board is small; it has three members."],
  commendations: ["E2E: consistent leadership character."],
  headline: "E2E fixture brief",
  id: "brief-1",
  include_voice_alignment: false,
  ministry_description: "E2E fixture: the approved description.",
  rationale: null,
  recommendation_level: "Recommended",
} as unknown as DonorBrief;

const org = {
  ein: null,
  entity_type: null,
  legal_name: "E2E Ministry",
  state_of_incorporation: null,
  year_founded: null,
} as unknown as Organizations;

const checks = [
  {
    raw_result: {
      note: "Charity Navigator API not connected yet. Manual reviewer check required.",
      status: "not_configured",
    },
    source: "charity_navigator",
    status: "not_applicable",
    summary:
      "Charity Navigator API not connected yet. Manual reviewer check required.",
  },
  {
    raw_result: {},
    source: "irs_teos",
    status: "pass",
    summary: "IRS record found for E2E Ministry with 501(c)(3) status.",
  },
] as unknown as ExternalCheck[];

function renderBrief() {
  // Callers used to hand the Brief the whole application, AI summary
  // included. Passed here on purpose: whatever reaches it, none of the AI
  // summary may be rendered.
  const props = {
    application: { ai_summary: JSON.stringify(AI_SUMMARY), id: "app-1" },
    brief,
    externalChecks: checks,
    org,
    voiceAlignment: null,
  } as unknown as ComponentProps<typeof SaveBriefV1>;

  // The whole server-rendered markup, not only the visible text.
  return renderToStaticMarkup(<SaveBriefV1 {...props} />);
}

describe("SaveBriefV1, the donor Brief", () => {
  it("shows the approved Brief and none of the AI reviewer summary (N1)", () => {
    const text = renderBrief();

    expect(text).toContain("E2E fixture: the approved description.");
    expect(text).toContain("E2E: consistent leadership character.");
    expect(text).toContain("E2E: the board is small; it has three members.");
    expect(text).not.toContain("AI-ONLY");
    expect(text).not.toContain("Key Areas of Assessment");
  });

  it("takes the tier from the approved Brief, not the AI label", () => {
    const text = renderBrief();

    // The AI says "hold" with low confidence everywhere, which would read
    // "Not ready". The approved level is Recommended.
    expect(text).not.toContain("Not ready");
    expect(text).toContain("SAVE Tier: Strong and worth knowing");
  });

  it("prints no raw check code and no staff note (N21)", () => {
    const text = renderBrief();

    expect(text).not.toMatch(/not_configured|not_applicable/i);
    expect(text).not.toContain("Manual reviewer check");
    expect(text).not.toContain("Charity Navigator");
    expect(text).toContain("Passed");
  });
});

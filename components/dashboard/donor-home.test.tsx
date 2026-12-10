// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { DonorHome } from "@/components/dashboard/donor-home";
import type { PublishedBriefCard } from "@/lib/donor-brief-view";

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

/**
 * The library card shows the approved sentences in full (review item N22).
 * It used to cut each one to its first clause and 8 to 10 words, so
 * "E2E: consistent leadership character" printed as "E2E".
 */

const card: PublishedBriefCard = {
  cautions: [
    "E2E: the board is small; two of its three members are related, which donors should weigh.",
  ],
  commendations: [
    "E2E: consistent leadership character, seen in person over several visits (fixture).",
  ],
  executiveSummary: "E2E fixture: trains volunteers. Runs groups weekly.",
  headline: "E2E fixture brief",
  highestRiskSeverity: null,
  id: "brief-1",
  organization: { legal_name: "E2E Ministry", primary_focus: ["Discipleship"] },
  recommendationLabel: "Recommended",
  reviewedAt: "2026-12-03T00:00:00Z",
  riskFlagCount: 0,
  saveTier: "Strong and worth knowing",
  score: null,
  slug: "e2e-fixture",
  voiceAlignment: {
    externalThemes: [
      "Faithful presence in the neighbourhood for many years (fixture)",
    ],
    insight: "E2E: both groups describe the same ministry.",
    internalThemes: [
      "Servant leadership, modelled by the senior staff (fixture)",
    ],
    status: "aligned",
  },
};

describe("DonorHome, the donor library", () => {
  it("shows every approved sentence in full (N22)", () => {
    const html = renderToStaticMarkup(<DonorHome briefs={[card]} />);

    for (const sentence of [
      ...card.commendations,
      ...card.cautions,
      ...card.voiceAlignment!.internalThemes,
      ...card.voiceAlignment!.externalThemes,
      card.executiveSummary!,
      card.voiceAlignment!.insight!,
    ]) {
      expect(html, sentence).toContain(sentence);
    }
  });
});

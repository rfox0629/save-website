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
 * A library card is a short pointer to the approved Brief (F-6): name,
 * recommendation, focus, location, assessed date, the first sentence of the
 * summary and a link. No counts, scores, flags or Voice Alignment themes.
 */

const card: PublishedBriefCard = {
  assessedOn: "December 2026",
  focus: ["Discipleship"],
  id: "brief-1",
  location: "Springfield, IL",
  name: "E2E Fixture Ministry",
  recommendation: "Recommended",
  slug: "e2e-fixture",
  summary: "E2E fixture: trains volunteers.",
};

describe("DonorHome, the donor library (F-6)", () => {
  it("shows the card's fields and links to the Brief", () => {
    const html = renderToStaticMarkup(<DonorHome briefs={[card]} />);

    for (const text of [
      card.name,
      card.recommendation!,
      card.location,
      "Discipleship",
      "Assessed December 2026",
      card.summary!,
      "Read the Brief →",
    ]) {
      expect(html, text).toContain(text);
    }
    expect(html).toContain('href="/donors/e2e-fixture"');
  });

  it("shows no flag count, score or Voice Alignment", () => {
    const html = renderToStaticMarkup(<DonorHome briefs={[card]} />);

    expect(html).not.toMatch(/flag|score|voice alignment/i);
  });

  it("keeps a preview's links inside the preview", () => {
    const html = renderToStaticMarkup(
      <DonorHome briefHrefPrefix="/preview/donor/" briefs={[card]} />,
    );

    expect(html).toContain('href="/preview/donor/e2e-fixture"');
  });
});

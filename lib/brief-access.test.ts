// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ rpc }) }));

import { hashBriefDocument } from "@/lib/brief-document-hash";
import {
  getBriefLibrary,
  getFullBrief,
  getPublicBriefSummary,
} from "@/lib/brief-access";
import { buildDonorBriefDocument } from "@/lib/donor-brief-view";

/**
 * Donor access (M-12, F-7): donors read only the approved snapshot, and a
 * snapshot that does not check out is never shown. All data is a fictional
 * E2E fixture.
 */

const document = buildDonorBriefDocument(
  {
    checks: [],
    diligence: null,
    organization: {
      focus: [],
      founded: null,
      location: "Springfield, IL",
      name: "E2E Fixture Ministry",
    },
  },
  {
    cautions: [],
    commendations: ["E2E commendation (fixture)."],
    generated_at: "2026-12-03T00:00:00Z",
    headline: null,
    include_voice_alignment: false,
    ministry_description: "E2E fixture summary.",
    rationale: null,
    recommendation_level: "Recommended",
    voice_alignment_statement: null,
  },
);
const hash = hashBriefDocument(document);

const validity = {
  assessedOn: "2026-12-10",
  nextReviewOn: "2027-12-10",
  status: "current" as const,
};
const stored = (change: Record<string, unknown> = {}) => ({
  contentHash: hash,
  document: JSON.parse(JSON.stringify(document)),
  slug: "e2e-fixture",
  validity,
  ...change,
});

const rpc = vi.hoisted(() => vi.fn());

describe("what donors and the public read (M-12)", () => {
  it("asks the database, as the reader", async () => {
    rpc.mockResolvedValue({ data: null, error: null });

    await getPublicBriefSummary("e2e-fixture");
    expect(rpc).toHaveBeenLastCalledWith("brief_public_summary", {
      p_slug: "e2e-fixture",
    });
    expect(await getFullBrief("e2e-fixture")).toBeNull();
    expect(rpc).toHaveBeenLastCalledWith("brief_full", {
      p_slug: "e2e-fixture",
    });
  });

  it("returns the approved snapshot and its dates", async () => {
    rpc.mockResolvedValue({ data: stored(), error: null });

    expect(await getFullBrief("e2e-fixture")).toEqual({
      document,
      slug: "e2e-fixture",
      validity,
    });
  });

  it("shows no snapshot that is not exactly what was approved", async () => {
    const altered = [
      stored({ contentHash: "0".repeat(64) }),
      stored({
        document: { ...JSON.parse(JSON.stringify(document)), cautions: ["x"] },
      }),
      stored({ document: { schemaVersion: 1 } }),
    ];

    for (const data of altered) {
      rpc.mockResolvedValue({ data, error: null });
      expect(await getFullBrief("e2e-fixture")).toBeNull();
    }

    rpc.mockResolvedValue({ data: [altered[0], stored()], error: null });
    expect(await getBriefLibrary()).toHaveLength(1);
  });

  it("never shows a refusal or a failure as an answer", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "PT403", message: "E2E: refused" },
    });

    await expect(getPublicBriefSummary("e2e-fixture")).rejects.toThrow();
    await expect(getFullBrief("e2e-fixture")).rejects.toThrow();
    await expect(getBriefLibrary()).rejects.toThrow();
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A score override is checked on the server, whatever the caller sends: the
 * staff form, the API route and the server action all reach the database
 * through `overrideCategoryScore`. A value outside the category's range must
 * never be written, and must not revoke a brief approval either, since
 * nothing changed.
 */

const mocks = vi.hoisted(() => ({
  revoke: vi.fn(async () => ({ revoked: false })),
  updates: [] as Array<Record<string, unknown>>,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/voice-alignment", () => ({
  getVoiceAlignmentSummary: vi.fn(),
}));
vi.mock("@/lib/brief-approval", () => ({
  revokeBriefApprovalForMaterialChange: mocks.revoke,
}));

// A signed-in, active reviewer.
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: { email: "reviewer@example.test", id: "reviewer-1" } },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              deactivated_at: null,
              display_name: "E2E Reviewer",
              id: "reviewer-1",
              organization_id: null,
              role: "reviewer",
            },
          }),
        }),
      }),
    }),
  }),
}));

const latestScore = {
  doctrine_score: 10,
  external_trust_score: 6,
  financial_score: 14,
  fruit_score: 12,
  governance_score: 9,
  id: "score-1",
  leadership_score: 15,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: async () => ({ data: [latestScore] }),
          }),
        }),
      }),
      update: (payload: Record<string, unknown>) => {
        mocks.updates.push(payload);
        return { eq: async () => ({ error: null }) };
      },
    }),
  }),
}));

import { overrideCategoryScore } from "./review";

beforeEach(() => {
  mocks.updates.length = 0;
  mocks.revoke.mockClear();
});

describe("overrideCategoryScore", () => {
  it.each([
    ["above the category maximum", "governance", 16],
    ["far above it", "external", 999],
    ["negative", "leadership", -5],
    ["fractional", "fruit", 7.5],
    ["not a number", "doctrine", "ten"],
    ["missing", "financial", undefined],
  ])(
    "refuses a score %s and writes nothing",
    async (_label, category, score) => {
      await expect(
        overrideCategoryScore({
          applicationId: "app-1",
          category,
          note: "E2E fixture override",
          score,
        }),
      ).rejects.toThrow(/whole number from 0 to \d+/);

      expect(mocks.updates).toHaveLength(0);
      expect(mocks.revoke).not.toHaveBeenCalled();
    },
  );

  it("refuses a category the engine does not score", async () => {
    await expect(
      overrideCategoryScore({
        applicationId: "app-1",
        category: "total_score",
        note: "E2E fixture override",
        score: 5,
      }),
    ).rejects.toThrow("Choose a score category to override.");

    expect(mocks.updates).toHaveLength(0);
  });

  it("writes an in-range override and recomputes the total", async () => {
    await overrideCategoryScore({
      applicationId: "app-1",
      category: "governance",
      note: "E2E fixture override",
      score: "15",
    });

    expect(mocks.updates).toHaveLength(1);
    expect(mocks.updates[0]).toMatchObject({
      governance_score: 15,
      override_notes: "[governance] E2E fixture override",
      total_score: 15 + 10 + 6 + 14 + 12 + 15,
    });
    expect(mocks.revoke).toHaveBeenCalledOnce();
  });
});

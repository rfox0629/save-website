// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A staff change to an external check changes External Signals on a
 * published Brief, so it revokes the second reviewer's approval, like a score
 * override does (review item N23).
 */

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  revoke: vi.fn(async () => {
    mocks.order.push("withdraw");
    return { revoked: true };
  }),
  writes: [] as Array<Record<string, unknown>>,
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

const existingCheck = {
  application_id: "app-1",
  id: "check-1",
  raw_result: {},
  source: "website",
  status: "flag",
  summary: "E2E fixture: website flagged.",
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({ data: [existingCheck] }),
            }),
          }),
        }),
      }),
      update: (payload: Record<string, unknown>) => {
        mocks.order.push("write");
        mocks.writes.push(payload);
        return { eq: async () => ({ error: null }) };
      },
    }),
  }),
}));

import { saveExternalCheck } from "./review";

beforeEach(() => {
  mocks.writes.length = 0;
  mocks.order.length = 0;
  mocks.revoke.mockClear();
});

describe("saveExternalCheck", () => {
  it("revokes the Brief's approval once the check is changed", async () => {
    await saveExternalCheck({
      applicationId: "app-1",
      note: "E2E fixture: confirmed by hand.",
      source: "website",
      status: "pass",
      summary: "E2E fixture: website reviewed.",
    });

    expect(mocks.writes).toHaveLength(1);
    expect(mocks.writes[0]).toMatchObject({
      source: "website",
      status: "pass",
    });
    expect(mocks.revoke).toHaveBeenCalledWith(
      "app-1",
      "the website external check is being changed",
    );
  });

  it("withdraws approval before it changes the check", async () => {
    await saveExternalCheck({
      applicationId: "app-1",
      source: "website",
      status: "pass",
      summary: "E2E fixture: website reviewed.",
    });

    expect(mocks.order).toEqual(["withdraw", "write"]);
  });

  it("changes nothing when the withdrawal fails", async () => {
    mocks.revoke.mockRejectedValueOnce(
      new Error("E2E: simulated history-write failure"),
    );

    await expect(
      saveExternalCheck({
        applicationId: "app-1",
        source: "website",
        status: "pass",
        summary: "E2E fixture: website reviewed.",
      }),
    ).rejects.toThrow("simulated history-write failure");
    expect(mocks.writes).toHaveLength(0);
  });
});

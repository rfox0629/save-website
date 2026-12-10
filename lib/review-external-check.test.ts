// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A staff change to an external check changes External Signals on a
 * published Brief, so it revokes the second reviewer's approval, like a score
 * override does (review item N23).
 */

const mocks = vi.hoisted(() => ({
  revoke: vi.fn(async () => ({ revoked: true })),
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
        mocks.writes.push(payload);
        return { eq: async () => ({ error: null }) };
      },
    }),
  }),
}));

import { saveExternalCheck } from "./review";

beforeEach(() => {
  mocks.writes.length = 0;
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
      "the website external check was changed",
    );
  });
});

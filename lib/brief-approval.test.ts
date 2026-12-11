// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The automatic withdrawal after a material change clears the approval and
 * writes its 'withdrawn' history event in one database transaction (the
 * brief_withdraw_approval function). The app never updates the Brief itself,
 * so a failed history write cannot leave a withdrawn Brief without its record,
 * or an approved one that should have been withdrawn. Fictional E2E data.
 */

const mocks = vi.hoisted(() => ({
  brief: null as Record<string, unknown> | null,
  rpc: vi.fn(),
  update: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const chain = {
        eq: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({ data: mocks.brief, error: null }),
        order: () => chain,
        select: () => chain,
        update: (payload: unknown) => {
          mocks.update(payload);
          return chain;
        },
      };
      return chain;
    },
    rpc: mocks.rpc,
  }),
}));

import { revokeBriefApprovalForMaterialChange } from "./brief-approval";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.brief = {
    application_id: "app-1",
    approved_by: "reviewer-2",
    approved_version_id: "version-1",
    id: "brief-1",
    published: true,
  };
});

describe("revokeBriefApprovalForMaterialChange", () => {
  it("withdraws through the atomic database function", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: { revoked: true, was_published: true },
      error: null,
    });

    const result = await revokeBriefApprovalForMaterialChange(
      "app-1",
      "E2E: the website check is being changed",
    );

    expect(mocks.rpc).toHaveBeenCalledWith("brief_withdraw_approval", {
      p_actor_email: null,
      p_actor_id: null,
      p_actor_name: null,
      p_brief_id: "brief-1",
      p_reason: "E2E: the website check is being changed",
    });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(result).toEqual({
      reason: "E2E: the website check is being changed",
      revoked: true,
      wasPublished: true,
    });
  });

  it("throws on a simulated history-write failure and writes nothing itself", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "E2E: simulated history-write failure" },
    });

    await expect(
      revokeBriefApprovalForMaterialChange("app-1", "E2E: reason"),
    ).rejects.toThrow("nothing was changed");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("does nothing for a Brief that is not approved", async () => {
    mocks.brief = { ...mocks.brief, approved_by: null };

    const result = await revokeBriefApprovalForMaterialChange(
      "app-1",
      "E2E: reason",
    );

    expect(result.revoked).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

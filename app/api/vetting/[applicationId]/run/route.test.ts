// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Re-running the evaluation rewrites the external checks and the score that
 * a published Brief shows donors. An approval given before the run no longer
 * describes what donors would read, so it is revoked before the run starts
 * (review item N23).
 */

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  revoke: vi.fn(),
  runFullVetting: vi.fn(),
  staff: vi.fn(),
  waitUntil: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("@vercel/functions", () => ({ waitUntil: mocks.waitUntil }));
vi.mock("@/lib/internal-token", () => ({
  isValidVettingRunToken: () => false,
}));
vi.mock("@/lib/review", () => ({
  requireReviewerMutationAccess: mocks.staff,
}));
vi.mock("@/lib/external/orchestrator", () => ({
  runFullVetting: mocks.runFullVetting,
}));
vi.mock("@/lib/brief-approval", () => ({
  revokeBriefApprovalForMaterialChange: mocks.revoke,
}));

const APP = "app-1";

function run() {
  return import("@/app/api/vetting/[applicationId]/run/route").then(
    ({ POST }) =>
      POST(new Request("http://127.0.0.1/api/vetting/app-1/run"), {
        params: { applicationId: APP },
      }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.order = [];
  mocks.staff.mockResolvedValue({ profile: { role: "reviewer" } });
  mocks.revoke.mockImplementation(async () => {
    mocks.order.push("revoke");
    return { revoked: true };
  });
  mocks.runFullVetting.mockImplementation(async () => {
    mocks.order.push("run");
  });
});

describe("POST /api/vetting/[applicationId]/run", () => {
  it("revokes the Brief's approval before the run changes anything", async () => {
    const response = await run();

    expect(response.status).toBe(200);
    expect(mocks.revoke).toHaveBeenCalledWith(
      APP,
      "the evaluation checks were run again",
    );
    expect(mocks.order).toEqual(["revoke", "run"]);
  });

  it("does not run when the approval cannot be revoked", async () => {
    mocks.revoke.mockRejectedValue(new Error("database unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await run();

    expect(response.status).toBe(500);
    expect(mocks.runFullVetting).not.toHaveBeenCalled();
    expect(mocks.waitUntil).not.toHaveBeenCalled();
  });

  it("revokes nothing for a refused caller", async () => {
    mocks.staff.mockRejectedValue(new Error("Forbidden"));

    const response = await run();

    expect(response.status).toBe(403);
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(mocks.runFullVetting).not.toHaveBeenCalled();
  });
});

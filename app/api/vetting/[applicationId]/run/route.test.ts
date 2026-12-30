// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { APP, supabase } from "@/lib/supabase.fixture";

/**
 * Who may start the evaluation: SAVE's own server right after a submission,
 * with its token, and staff clear of any conflict. The route only starts it.
 * Nothing changes until the run has its results (orchestrator.test.ts).
 */

const mocks = vi.hoisted(() => ({
  runFullVetting: vi.fn(),
  token: false,
  waitUntil: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@vercel/functions", () => ({ waitUntil: mocks.waitUntil }));
vi.mock("@/lib/internal-token", () => ({
  isValidVettingRunToken: () => mocks.token,
}));
vi.mock("@/lib/external/orchestrator", () => ({
  runFullVetting: mocks.runFullVetting,
}));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

import { POST } from "@/app/api/vetting/[applicationId]/run/route";

const run = () =>
  POST(new Request("http://127.0.0.1/api/vetting/app-1/run"), {
    params: { applicationId: APP },
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.token = false;
  mocks.runFullVetting.mockResolvedValue(undefined);
  supabase.reset();
});

describe("POST /api/vetting/[applicationId]/run", () => {
  it("starts the run in a staff member's name", async () => {
    const actor = supabase.signInAs("reviewer");
    const response = await run();

    expect(response.status).toBe(200);
    expect(mocks.runFullVetting).toHaveBeenCalledWith(APP, actor);
    expect(mocks.waitUntil).toHaveBeenCalledOnce();
    expect(supabase.writes).toEqual([]);
  });

  it("starts it in nobody's name for SAVE's own server", async () => {
    mocks.token = true;

    expect((await run()).status).toBe(200);
    expect(mocks.runFullVetting).toHaveBeenCalledWith(APP, null);
  });

  it("refuses someone who has declared a conflict on this application", async () => {
    supabase.signInAs("reviewer");
    supabase.tables.assessment_declarations = [
      {
        application_id: APP,
        declarant_id: "reviewer-1",
        has_disqualifying_conflict: true,
      },
    ];

    expect((await run()).status).toBe(403);
    expect(mocks.runFullVetting).not.toHaveBeenCalled();
  });

  it("outlives a run that fails: nothing was recorded, and the log says so", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    supabase.signInAs("reviewer");
    mocks.runFullVetting.mockRejectedValue(new Error("E2E: down"));

    expect((await run()).status).toBe(200);
    await mocks.waitUntil.mock.calls[0][0];
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("nothing was recorded"),
      expect.any(Error),
    );
  });
});

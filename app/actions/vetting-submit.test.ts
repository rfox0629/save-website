// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Submitting the Complete Application records the submission, then starts
 * SAVE's evaluation run. When that start failed, the ministry was told its
 * submission had failed although it was recorded and locked, and nothing tried
 * the start again.
 */

const mocks = vi.hoisted(() => {
  const writes: string[] = [];

  const rows: Record<string, unknown> = {
    applications: { id: "app-fixture", status: "inquiry_approved" },
    inquiry_responses: null,
    vetting_responses: { submitted_at: null },
  };

  const client = {
    from(table: string) {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;

      Object.assign(builder, {
        eq: chain,
        limit: chain,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        order: chain,
        select: chain,
        then: (
          resolve: (value: unknown) => unknown,
          reject: (reason: unknown) => unknown,
        ) => Promise.resolve({ data: null, error: null }).then(resolve, reject),
        update: (values: Record<string, unknown>) => {
          writes.push(`update ${table} ${Object.keys(values).join(",")}`);
          return builder;
        },
        upsert: () => {
          writes.push(`upsert ${table}`);
          return builder;
        },
      });

      return builder;
    },
  };

  return { client, writes };
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: () => new Headers({ host: "127.0.0.1:9" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/lib/view-mode", () => ({
  getViewerContext: async () => ({
    canPreview: false,
    currentViewMode: "ministry",
    organizationId: "org-fixture",
    realRole: "ministry",
    userId: "user-fixture",
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => mocks.client }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => mocks.client,
}));
vi.mock("@/lib/internal-token", () => ({
  vettingRunToken: () => "fixture-token",
}));
// The answers' own validation has its tests; here any answers will do.
vi.mock("@/lib/vetting", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vetting")>()),
  vettingFormSchema: {
    safeParse: (data: unknown) => ({ data, success: true }),
  },
}));

import { submitVetting } from "@/app/actions/vetting";
import { completeVettingAnswers } from "@/lib/vetting-answers.fixture";

const RECORDED = [
  "upsert vetting_responses",
  "update vetting_responses submitted_at",
  "update applications status",
];

let fetchMock: ReturnType<typeof vi.fn>;
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mocks.writes.length = 0;
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  logged.mockRestore();
});

async function submit() {
  const pending = submitVetting(completeVettingAnswers, "app-fixture");
  // Lets the retries' pauses pass.
  await vi.advanceTimersByTimeAsync(60_000);
  return pending;
}

describe("submitting the Complete Application", () => {
  it("starts the evaluation run", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));

    await expect(submit()).resolves.toEqual({
      applicationId: "app-fixture",
      evaluationStarted: true,
    });
    expect(mocks.writes).toEqual(RECORDED);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "http://127.0.0.1:9/api/vetting/app-fixture/run",
    );
  });

  it("tries the start again when the run route cannot be reached", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));

    await expect(submit()).resolves.toEqual({
      applicationId: "app-fixture",
      evaluationStarted: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["cannot be reached", () => Promise.reject(new TypeError("fetch failed"))],
    [
      "keeps failing",
      () => Promise.resolve(new Response("{}", { status: 502 })),
    ],
  ])(
    "does not tell the ministry a recorded submission failed when the run route %s",
    async (_case, attempt) => {
      fetchMock.mockImplementation(attempt);

      const result = await submit();

      expect(result).toEqual({
        applicationId: "app-fixture",
        evaluationStarted: false,
      });
      expect(mocks.writes).toEqual(RECORDED);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      // Left for staff, and said so in the server log.
      expect(String(logged.mock.calls.at(-1)?.[0])).toMatch(
        /could not be started after 3 attempts.*The submission is recorded/,
      );
    },
  );
});

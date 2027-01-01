// @vitest-environment node
import { readdirSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { DECLARED_CONFLICT_MESSAGE } from "@/lib/declaration-shared";
import { APP, supabase } from "@/lib/supabase.fixture";

/**
 * Every staff API route authenticates before anything else and answers a
 * refused caller with 401 (no session) or 403 (signed in, but not staff, or
 * staff who have not finished signing in), never 400. Clients and monitoring
 * read the status: a refusal reported as "bad input" hides who was refused.
 *
 * The routes are read from the files, so a new one is always tested.
 */

const ai = vi.hoisted(() => ({ completeJson: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/ai/openai", async (original) => ({
  ...(await original<typeof import("@/lib/ai/openai")>()),
  completeJson: ai.completeJson,
}));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

type Handler = (request: Request, context: never) => Promise<Response>;
type RouteModule = Partial<Record<"GET" | "PATCH" | "POST", Handler>>;

/** The ministry's own status page, and a Voice Alignment respondent's form. */
const NOT_FOR_STAFF = [
  "status/[applicationId]",
  "voice-alignment/[token]/response",
];
const ROUTES = readdirSync(__dirname, { encoding: "utf8", recursive: true })
  .filter((file) => path.basename(file) === "route.ts")
  .map((file) => path.dirname(file))
  .filter((name) => !NOT_FOR_STAFF.includes(name))
  .sort();

const load = (name: string) =>
  import(path.join(__dirname, name, "route.ts")) as Promise<RouteModule>;

async function call(name: string, body: unknown = {}, method?: string) {
  const route = await load(name);
  const handlers = (["GET", "PATCH", "POST"] as const).filter(
    (verb) => route[verb] && (!method || verb === method),
  );
  const params = Object.fromEntries(
    Array.from(name.matchAll(/\[(\w+)\]/g), ([, key]) => [key, APP]),
  );

  return Promise.all(
    handlers.map(async (verb) => {
      const response = await route[verb]!(
        new Request("http://127.0.0.1/api/test", {
          ...(verb === "GET" ? {} : { body: JSON.stringify(body) }),
          method: verb,
        }),
        { params } as never,
      );

      return { error: (await response.json()).error, status: response.status };
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("STAFF_TWO_STEP_SIGN_IN", "required");
  vi.clearAllMocks();
  supabase.reset();
});

it("covers every staff route", () => {
  expect(ROUTES.length).toBeGreaterThanOrEqual(25);
});

describe.each(ROUTES)("/api/%s", (name) => {
  it.each<[string, () => unknown, number, RegExp]>([
    ["nobody", () => undefined, 401, /^Unauthorized$/],
    [
      "an account with no role",
      () => supabase.signInAs(null),
      403,
      /^Forbidden$/,
    ],
    ["a ministry", () => supabase.signInAs("ministry"), 403, /^Forbidden$/],
    ["a donor", () => supabase.signInAs("donor"), 403, /^Forbidden$/],
    [
      "a closed staff account",
      () =>
        supabase.signInAs("admin", {
          profile: { deactivated_at: "2026-12-01T00:00:00Z" },
        }),
      403,
      /^Forbidden$/,
    ],
    [
      "staff with a password and no code",
      () => supabase.signInAs("admin", { level: "aal1" }),
      403,
      /Enter your sign-in code/,
    ],
    [
      "staff with no authenticator",
      () => supabase.signInAs("admin", { authenticators: 0, level: "aal1" }),
      403,
      /Set up two-step sign-in/,
    ],
    [
      "staff who have not accepted the confidentiality rules",
      () =>
        supabase.signInAs("admin", {
          profile: { confidentiality_version: null },
        }),
      403,
      /confidentiality rules/,
    ],
  ])("refuses %s", async (_who, signIn, status, message) => {
    signIn();
    const answers = await call(name);

    expect(answers.length).toBeGreaterThan(0);
    for (const answer of answers) {
      expect(answer.status).toBe(status);
      expect(answer.error).toMatch(message);
    }
    expect(supabase.calls).toEqual([]);
    expect(supabase.writes).toEqual([]);
    expect(ai.completeJson).not.toHaveBeenCalled();
  });
});

describe("past the door", () => {
  it.each([
    ["organizations/[id]/library-visibility", { visible: true }],
    ["applications/[id]/decision", { decision: "approved" }],
    ["applications/[id]/diligence", { action: "clear_exception" }],
    ["staff", { email: "e2e@example.test", name: "E2E", role: "reviewer" }],
    ["staff/[userId]", { change: "staff_deactivated", reason: "E2E fixture" }],
  ])(
    "a reviewer is refused what only an administrator does: %s",
    async (name, body) => {
      supabase.signInAs("reviewer");
      const [answer] = await call(name, body);

      expect(answer.status).toBe(403);
      expect(answer.error).toMatch(/administrator/);
      expect(supabase.calls).toEqual([]);
      expect(supabase.writes).toEqual([]);
    },
  );

  it("a decline names what is done, and the proposal it answers", async () => {
    supabase.signInAs("admin");

    for (const body of [
      {},
      { action: "decide" },
      { action: "approve" },
      { action: "withdraw", proposal_id: 1 },
    ]) {
      const [answer] = await call("applications/[id]/decline", body);
      expect(answer.status, JSON.stringify(body)).toBe(400);
    }
    expect(supabase.calls).toEqual([]);
  });

  it.each<[string, unknown, string?]>([
    ["applications/[id]/ai-summary", {}],
    ["applications/[id]/roadmap", { title: "E2E fixture" }],
    ["applications/[id]/roadmap", { action: "set_findings_shared" }],
    ["applications/[id]/roadmap/[itemId]", { status: "verified" }],
    [
      "applications/[id]/voice-alignment/requests",
      {
        requestType: "external",
        respondentEmail: "e2e@example.test",
        respondentName: "E2E Respondent",
      },
    ],
    ["applications/[id]/voice-alignment/summary", {}, "POST"],
    ["vetting/[applicationId]/run", {}],
    ["organizations/[id]/library-visibility", { visible: true }],
  ])(
    "someone who declared a conflict adds nothing to the assessment: %s %j",
    async (name, body, method) => {
      supabase.signInAs("admin");
      supabase.tables.applications = [{ id: APP, organization_id: APP }];
      supabase.tables.assessment_declarations = [
        {
          application_id: APP,
          declarant_id: "admin-1",
          has_disqualifying_conflict: true,
        },
      ];
      const [answer] = await call(name, body, method);

      expect(answer).toEqual({ error: DECLARED_CONFLICT_MESSAGE, status: 403 });
      expect(supabase.calls).toEqual([]);
      expect(supabase.writes).toEqual([]);
      expect(ai.completeJson).not.toHaveBeenCalled();
    },
  );

  it("invalid input from staff is a 400", async () => {
    supabase.signInAs("admin");
    const [answer] = await call("applications/[id]/inquiry-decision", {
      action: "publish",
    });

    expect(answer.status).toBe(400);
    expect(supabase.calls).toEqual([]);
  });

  it("the database's own refusal keeps its status and its words", async () => {
    supabase.signInAs("reviewer");
    supabase.replies = [
      { error: { code: "PT403", message: "E2E: you declared a conflict." } },
    ];
    const [answer] = await call("applications/[id]/notes", { note: "E2E" });

    expect(answer).toEqual({
      error: "E2E: you declared a conflict.",
      status: 403,
    });
  });

  it("staff get through", async () => {
    supabase.signInAs("reviewer");
    const [answer] = await call("applications/[id]/notes", {
      note: "E2E fixture note",
    });

    expect(answer.status).toBe(200);
    expect(supabase.onlyCall("assessment_add_note")).toMatchObject({
      p_note: "E2E fixture note",
    });
  });
});

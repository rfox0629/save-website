// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Board members' answers about challenging leadership (M-6) are confidential:
 * only staff clear of any conflict on the assessment read them, they never
 * travel with the invitation list, and the AI synthesis never sees them.
 */

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  prompts: [] as string[],
  tables: {} as Record<string, Record<string, unknown>[]>,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("@/lib/brief-versions", () => ({}));
vi.mock("@/lib/review", () => ({
  requireReviewerMutationAccess: vi.fn(async () => ({})),
}));
vi.mock("@/lib/ai/openai", () => ({
  completeJson: async (prompt: string) => {
    db.prompts.push(prompt);
    return null;
  },
  extractJsonObject: (text: string) => text,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let rows = db.tables[table] ?? [];
      const query: Record<string, unknown> = {
        eq: (column: string, value: unknown) => {
          rows = rows.filter((row) => row[column] === value);
          return query;
        },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        order: () => query,
        select: (columns: string) => {
          if (columns !== "*" && !columns.includes("(")) {
            const names = columns.split(",").map((name) => name.trim());
            query.then = (resolve: (value: unknown) => unknown) =>
              Promise.resolve({
                data: rows.map((row) =>
                  Object.fromEntries(names.map((name) => [name, row[name]])),
                ),
                error: null,
              }).then(resolve);
          }
          return query;
        },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(resolve),
      };

      return query;
    },
  }),
}));

import {
  generateVoiceAlignmentSummary,
  getBoardOversight,
  getVoiceAlignmentSummary,
} from "@/lib/voice-alignment";

const PRIVATE = "E2E fixture: the chair overrules the board.";

function response(id: string, overrides: Row = {}): Row {
  return {
    application_id: "app-1",
    board_oversight_explanation: null,
    board_oversight_rating: null,
    id,
    is_board_member: false,
    leader_character: `E2E fixture: character by ${id}.`,
    request_id: `request-${id}`,
    request_type: "internal",
    respondent_name: `E2E ${id}`,
    role_relationship: "Staff",
    submitted_at: "2026-12-20T00:00:00Z",
    ...overrides,
  };
}

function declared(userId: string, conflict: boolean): Row {
  return {
    application_id: "app-1",
    declarant_id: userId,
    has_disqualifying_conflict: conflict,
  };
}

beforeEach(() => {
  db.prompts = [];
  db.tables = {
    applications: [
      { id: "app-1", organization_id: "org-1", organizations: { id: "org-1" } },
    ],
    assessment_declarations: [
      declared("clear", false),
      declared("conflicted", false),
      declared("conflicted", true),
    ],
    voice_alignment_requests: [
      { application_id: "app-1", id: "request-board", expires_at: null },
      { application_id: "app-1", id: "request-waiting", expires_at: null },
    ],
    voice_alignment_responses: [
      response("board", {
        board_oversight_explanation: PRIVATE,
        board_oversight_rating: 2,
        is_board_member: true,
        role_relationship: "Board treasurer",
      }),
      response("two"),
      response("three"),
      response("four", { request_type: "external" }),
      response("five", { request_type: "external" }),
    ],
  };
});

describe("who reads an individual board answer", () => {
  it("shows it to someone who has declared no conflict", async () => {
    expect(await getBoardOversight("app-1", "clear")).toEqual({
      answerCount: 1,
      answers: [
        {
          explanation: PRIVATE,
          id: "board",
          name: "E2E board",
          rating: 2,
          role: "Board treasurer",
          submittedAt: "2026-12-20T00:00:00Z",
        },
      ],
    });
  });

  it.each([
    ["has not declared", "undeclared"],
    ["ever declared a conflict", "conflicted"],
    ["has no account", null],
  ])("gives only the count to someone who %s", async (_case, userId) => {
    expect(await getBoardOversight("app-1", userId)).toEqual({
      answerCount: 1,
      answers: null,
    });
  });
});

it("tells the invitation list that an answer arrived, not what it says", async () => {
  const summary = await getVoiceAlignmentSummary("app-1");

  expect(summary.invites.map((invite) => invite.responded)).toEqual([
    true,
    false,
  ]);
  expect(JSON.stringify(summary)).not.toContain("E2E fixture");
});

it("never sends a board answer to the AI synthesis", async () => {
  await expect(generateVoiceAlignmentSummary("app-1")).rejects.toThrow();

  expect(db.prompts).toHaveLength(1);
  expect(db.prompts[0]).toContain("character by board");
  expect(db.prompts[0]).not.toContain(PRIVATE);
  expect(db.prompts[0]).not.toMatch(/board_oversight|is_board_member/);
});

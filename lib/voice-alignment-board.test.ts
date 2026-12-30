// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { APP, supabase } from "@/lib/supabase.fixture";
import {
  generateVoiceAlignmentSummary,
  getBoardOversight,
  getVoiceAlignmentSummary,
  readBoardAnswers,
} from "@/lib/voice-alignment";

/**
 * Board members' answers about challenging leadership (M-6) are confidential:
 * only staff clear of any conflict on the assessment read them, each reading
 * is on record, they never travel with the invitation list, and the AI
 * synthesis never sees them. The synthesis is a suggestion: saving one
 * withdraws no approval (P-2).
 */

type Row = Record<string, unknown>;

const ai = vi.hoisted(() => ({
  answer: null as string | null,
  prompts: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/ai/openai", () => ({
  completeJson: async (prompt: string) => {
    ai.prompts.push(prompt);
    return ai.answer;
  },
  extractJsonObject: (text: string) => text,
}));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

const PRIVATE = "E2E fixture: the chair overrules the board.";

function response(id: string, overrides: Row = {}): Row {
  return {
    application_id: APP,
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

function declare(...conflicts: boolean[]) {
  supabase.tables.assessment_declarations = conflicts.map((conflict) => ({
    application_id: APP,
    declarant_id: "reviewer-1",
    has_disqualifying_conflict: conflict,
  }));
}

beforeEach(() => {
  ai.answer = null;
  ai.prompts = [];
  supabase.reset();
  supabase.signInAs("reviewer");
  supabase.tables = {
    applications: [
      { id: APP, organization_id: "org-1", organizations: { id: "org-1" } },
    ],
    voice_alignment_requests: [
      { application_id: APP, expires_at: null, id: "request-board" },
      { application_id: APP, expires_at: null, id: "request-waiting" },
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
  it("someone who has declared no conflict, once it is on record that they did", async () => {
    declare(false);

    expect(await getBoardOversight(APP, "reviewer-1")).toEqual({
      answerCount: 1,
      mayReadAnswers: true,
    });
    expect(await readBoardAnswers(APP)).toEqual([
      {
        explanation: PRIVATE,
        id: "board",
        name: "E2E board",
        rating: 2,
        role: "Board treasurer",
        submittedAt: "2026-12-20T00:00:00Z",
      },
    ]);
    expect(supabase.onlyCall("staff_record_access")).toMatchObject({
      p_action: "voice_alignment_responses_viewed",
      p_actor: { id: "reviewer-1" },
    });
  });

  it("nobody, when the reading cannot be recorded", async () => {
    declare(false);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    supabase.replies = [{ error: { code: "XX000", message: "E2E: down" } }];

    await expect(readBoardAnswers(APP)).rejects.toMatchObject({ status: 500 });
  });

  it.each([
    ["has not declared", []],
    ["ever declared a conflict", [true, false]],
  ])("not someone who %s", async (_case, conflicts) => {
    declare(...conflicts);

    expect(await getBoardOversight(APP, "reviewer-1")).toEqual({
      answerCount: 1,
      mayReadAnswers: false,
    });
    await expect(readBoardAnswers(APP)).rejects.toThrow(
      /declared no conflict of interest/,
    );
    expect(supabase.calls).toEqual([]);
  });
});

it("tells the invitation list that an answer arrived, not what it says", async () => {
  const summary = await getVoiceAlignmentSummary(APP);

  expect(summary.invites.map((invite) => invite.responded)).toEqual([
    true,
    false,
  ]);
});

describe("the AI synthesis", () => {
  it("is never sent a board answer", async () => {
    await expect(generateVoiceAlignmentSummary(APP)).rejects.toThrow();

    expect(ai.prompts).toHaveLength(1);
    expect(ai.prompts[0]).toContain("character by board");
    expect(ai.prompts[0]).not.toContain(PRIVATE);
    expect(ai.prompts[0]).not.toMatch(/board_oversight|is_board_member/);
    expect(supabase.writes).toEqual([]);
  });

  it("is saved as a suggestion, and touches no approval", async () => {
    const themes = { concerns: [], strengths: [], themes: [] };
    ai.answer = JSON.stringify({
      alignment_insight: "E2E fixture insight.",
      alignment_status: "misaligned",
      external_summary: themes,
      follow_up_questions: [],
      internal_summary: themes,
    });
    await generateVoiceAlignmentSummary(APP);

    expect(supabase.calls).toEqual([]);
    expect(supabase.writes).toEqual([
      {
        table: "voice_alignment_summaries",
        type: "upsert",
        values: expect.not.objectContaining({
          confirmed_status: expect.anything(),
        }),
      },
    ]);
  });

  it("is not asked for with too few responses", async () => {
    supabase.tables.voice_alignment_responses = [response("one")];

    expect(await generateVoiceAlignmentSummary(APP)).toMatchObject({
      state: "insufficient_data",
    });
    expect(ai.prompts).toEqual([]);
  });
});

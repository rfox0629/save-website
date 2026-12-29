// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A Voice Alignment link is the respondent's only credential, so it stops
 * working once it expires. The route runs the real
 * `submitVoiceAlignmentResponse` against a stand-in database: an expired
 * invitation must be answered 410 and nothing may be written.
 */

const db = vi.hoisted(() => ({
  inserts: [] as Array<{ table: string; row: unknown }>,
  request: null as Record<string, unknown> | null,
  response: null as Record<string, unknown> | null,
  updates: [] as Array<{ table: string; row: unknown }>,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("@/lib/ai/openai", () => ({
  completeJson: vi.fn(),
  extractJsonObject: vi.fn(),
}));
vi.mock("@/lib/review", () => ({
  requireReviewerMutationAccess: vi.fn(async () => {
    throw new Error("Unauthorized");
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: async (row: unknown) => {
        db.inserts.push({ row, table });
        return { error: null };
      },
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (table === "voice_alignment_requests") {
              return { data: db.request };
            }

            if (table === "voice_alignment_responses") {
              return { data: db.response };
            }

            return {
              data:
                table === "organizations"
                  ? { id: "org-1", legal_name: "E2E Fixture Ministry" }
                  : { id: "app-1" },
            };
          },
        }),
      }),
      update: (row: unknown) => {
        db.updates.push({ row, table });
        return { eq: async () => ({ error: null }) };
      },
    }),
  }),
}));

import { POST } from "./route";

const VALID_INTERNAL_ANSWERS = {
  growthAreas: "E2E fixture: written policies for volunteers.",
  internalCulture: "E2E fixture: prayerful and open to correction.",
  isBoardMember: false,
  leaderCharacter: "E2E fixture: humble, consistent and accountable.",
  orgStrengths: "E2E fixture: patient one-to-one discipleship.",
  relationship: "Staff member",
  respondentEmail: "e2e-respondent@example.test",
  respondentName: "E2E Respondent",
  trustRecommendation: "Yes",
  yearsContextKnown: "Four years",
};

function invitation(expiresAt: string | undefined) {
  return {
    application_id: "app-1",
    created_at: "2026-10-01T00:00:00.000Z",
    ...(expiresAt === undefined ? {} : { expires_at: expiresAt }),
    id: "request-1",
    invite_token: "token-1",
    organization_id: "org-1",
    request_type: "internal",
    respondent_email: "e2e-respondent@example.test",
    respondent_name: "E2E Respondent",
    status: "pending",
  };
}

function respond(body: unknown = VALID_INTERNAL_ANSWERS) {
  return POST(
    new Request("http://127.0.0.1/api/voice-alignment/token-1/response", {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }),
    { params: { token: "token-1" } },
  );
}

beforeEach(() => {
  db.inserts.length = 0;
  db.updates.length = 0;
  db.request = null;
  db.response = null;
});

describe("POST /api/voice-alignment/[token]/response", () => {
  it("refuses an expired invitation with 410 and writes nothing", async () => {
    db.request = invitation(new Date(Date.now() - 60_000).toISOString());

    const response = await respond();

    expect(response.status).toBe(410);
    expect((await response.json()).error).toMatch(/expired/);
    expect(db.inserts).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
  });

  it("accepts a response before the invitation expires", async () => {
    db.request = invitation(new Date(Date.now() + 86_400_000).toISOString());

    const response = await respond();

    expect(response.status).toBe(200);
    expect(db.inserts).toHaveLength(1);
    expect(db.updates).toHaveLength(1);
  });

  it("answers an unknown link 404", async () => {
    const response = await respond();

    expect(response.status).toBe(404);
    expect(db.inserts).toHaveLength(0);
  });

  it("answers an invitation already answered 409", async () => {
    db.request = invitation(new Date(Date.now() + 86_400_000).toISOString());
    db.response = { id: "response-1", request_id: "request-1" };

    const response = await respond();

    expect(response.status).toBe(409);
    expect(db.inserts).toHaveLength(0);
  });

  it("answers incomplete answers 400 with a readable message", async () => {
    db.request = invitation(new Date(Date.now() + 86_400_000).toISOString());

    const response = await respond({
      ...VALID_INTERNAL_ANSWERS,
      leaderCharacter: "",
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Leader character feedback is required.",
    });
    expect(db.inserts).toHaveLength(0);
  });

  describe("the board member question (M-6)", () => {
    const BOARD_ANSWERS = {
      ...VALID_INTERNAL_ANSWERS,
      boardOversightExplanation: "E2E fixture: we questioned a budget line.",
      boardOversightRating: 4,
      isBoardMember: true,
    };

    beforeEach(() => {
      db.request = invitation(new Date(Date.now() + 86_400_000).toISOString());
    });

    it("stores a board member's rating and explanation", async () => {
      expect((await respond(BOARD_ANSWERS)).status).toBe(200);
      expect(db.inserts[0]?.row).toMatchObject({
        board_oversight_explanation: BOARD_ANSWERS.boardOversightExplanation,
        board_oversight_rating: 4,
        is_board_member: true,
      });
    });

    it.each([
      ["rating", { boardOversightRating: null }, /Rate how empowered/],
      ["explanation", { boardOversightExplanation: " " }, /Explain your board/],
      ["answer about the board", { isBoardMember: null }, /serve on the/],
    ])(
      "asks a board member for the missing %s",
      async (_case, gap, message) => {
        const response = await respond({ ...BOARD_ANSWERS, ...gap });

        expect(response.status).toBe(400);
        expect((await response.json()).error).toMatch(message);
        expect(db.inserts).toHaveLength(0);
      },
    );

    it("keeps no board answer from someone who does not serve on it", async () => {
      expect(
        (await respond({ ...BOARD_ANSWERS, isBoardMember: false })).status,
      ).toBe(200);
      expect(db.inserts[0]?.row).toMatchObject({
        board_oversight_explanation: null,
        board_oversight_rating: null,
        is_board_member: false,
      });
    });

    it("is not asked of an external respondent", async () => {
      db.request = { ...db.request, request_type: "external" };

      const response = await respond({
        ...BOARD_ANSWERS,
        concernsInconsistencies: "E2E fixture: none in four years.",
        orgLeaderDescription: "E2E fixture: a steady presence.",
        positiveObservations: "E2E fixture: keeps its commitments.",
        supportRecommendation: "Yes",
      });

      expect(response.status).toBe(200);
      expect(db.inserts[0]?.row).toMatchObject({
        board_oversight_explanation: null,
        board_oversight_rating: null,
        is_board_member: null,
      });
    });
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/brief/approve/route";
import { buildLiveBrief } from "@/lib/assessment-change";
import {
  BRIEF_CHANGED_MESSAGE,
  CONCERNS_NOT_CONFIRMED_MESSAGE,
  formatWithdrawalMessage,
} from "@/lib/brief-review";
import { APP, briefInputs, supabase } from "@/lib/supabase.fixture";

/**
 * Second-reviewer approval of a SAVE Brief (F-4, F-5, F-7, M-2 and the
 * conflict-of-interest declaration). The reviewer approves the exact document
 * and record they saw. The approval, its version, the declaration and the
 * history event are one database transaction, so the route itself never
 * writes; the rules it enforces (author, level, concerns, time with
 * leadership) are tested in supabase/tests/assessment-integrity.test.sql.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

const DECLARATION = {
  has_disqualifying_conflict: false,
  relationships: "None",
};
const BASIS = { hard_stop: false, indicated_level: "Recommended", score: 78 };
const CONCERN = {
  checked_at: "2026-11-20T00:00:00.000Z",
  id: "check-1",
  raw_status: null,
  recorded_by_reviewer: false,
  source: "website",
  status: "flag",
};

async function post(body: Record<string, unknown>) {
  const response = await POST(
    new Request("http://localhost/api/brief/approve", {
      body: JSON.stringify({ application_id: APP, ...body }),
      method: "POST",
    }),
  );

  return { body: await response.json(), status: response.status };
}

/** What the page sends for the Brief as it stands. */
function approval(change: Record<string, unknown> = {}) {
  return {
    approve: true,
    basis: BASIS,
    content_hash: buildLiveBrief(supabase.inputs!)!.hash,
    declaration: DECLARATION,
    ...change,
  };
}

let reviewer: unknown;

beforeEach(() => {
  supabase.reset();
  reviewer = supabase.signInAs("reviewer");
  supabase.tables.donor_briefs = [{ application_id: APP, id: "brief-1" }];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("approving a SAVE Brief", () => {
  it("sends the document and the record the reviewer saw, with their declaration", async () => {
    supabase.replies = [{ data: { version: 3 } }];
    const { body, status } = await post(approval());

    expect(status).toBe(200);
    expect(body).toEqual({ approved: true, ok: true, version: 3 });
    const call = supabase.onlyCall("brief_review_approve");
    expect(call).toMatchObject({
      p_actor: reviewer,
      p_application_id: APP,
      p_basis: BASIS,
      p_declaration: { relationships: "None" },
    });
    expect(call.p_plan).toMatchObject(buildLiveBrief(briefInputs())!);
    expect(supabase.writes).toEqual([]);
  });

  it("approves nothing when the Brief is not the one the reviewer read", async () => {
    for (const content_hash of ["b".repeat(64), undefined]) {
      const { body, status } = await post(approval({ content_hash }));

      expect(status).toBe(409);
      expect(body.error).toBe(BRIEF_CHANGED_MESSAGE);
    }
    expect(supabase.calls).toEqual([]);
  });

  it("approves nothing when the Brief changes while the approval is being saved", async () => {
    const request = approval();
    supabase.replies = [{ error: { code: "PT409", message: "E2E: changed" } }];
    supabase.afterCall = () => {
      const { brief, ...rest } = briefInputs();
      supabase.inputs = {
        ...rest,
        brief: { ...brief!, cautions: ["E2E fixture: a new caution."] },
      };
    };
    const { body, status } = await post(request);

    // The second attempt sees the new Brief, and stops before asking again.
    expect(status).toBe(409);
    expect(body.error).toBe(BRIEF_CHANGED_MESSAGE);
    expect(supabase.calls).toHaveLength(1);
  });

  it("answers with the database's refusal, such as an author approving their own Brief", async () => {
    supabase.replies = [
      { error: { code: "PT403", message: "E2E: you wrote this Brief." } },
    ];

    expect(await post(approval())).toEqual({
      body: { error: "E2E: you wrote this Brief." },
      status: 403,
    });
  });

  it("says that nothing was changed when the transaction fails", async () => {
    supabase.replies = [{ error: { code: "XX000", message: "E2E: down" } }];
    const { body, status } = await post(approval());

    expect(status).toBe(500);
    expect(body.error).toMatch(/nothing was changed/);
    expect(supabase.writes).toEqual([]);
  });

  it("needs the declaration first", async () => {
    const { status } = await post(approval({ declaration: undefined }));

    expect(status).toBe(400);
    expect(supabase.calls).toEqual([]);
  });

  it("records a declared conflict, and approves nothing", async () => {
    const { status } = await post(
      approval({
        declaration: {
          has_disqualifying_conflict: true,
          relationships: "E2E: I serve on its board (fixture).",
        },
      }),
    );

    expect(status).toBe(403);
    expect(supabase.calls).toEqual([]);
    expect(supabase.writes).toEqual([
      {
        table: "assessment_declarations",
        type: "insert",
        values: expect.objectContaining({
          has_disqualifying_conflict: true,
          role: "second_reviewer",
          stage: "brief_approval",
        }),
      },
    ]);
  });

  it("needs the reviewer to confirm each concern is addressed (F-5)", async () => {
    supabase.inputs = briefInputs({ checks: [CONCERN] });

    const unconfirmed = await post(approval());
    expect(unconfirmed.status).toBe(400);
    expect(unconfirmed.body.error).toBe(CONCERNS_NOT_CONFIRMED_MESSAGE);
    expect(supabase.calls).toEqual([]);

    const confirmed = await post(approval({ concerns_addressed: true }));
    expect(confirmed.status).toBe(200);
  });
});

describe("sending a Brief back", () => {
  const sendBack = {
    declaration: DECLARATION,
    outcome: "changes_requested",
    review_note: "E2E: please name the board members (fixture).",
  };

  it("records the reviewer's notes with their declaration", async () => {
    const { status } = await post(sendBack);

    expect(status).toBe(200);
    expect(supabase.onlyCall("brief_review_send_back")).toMatchObject({
      p_actor: reviewer,
      p_declaration: { relationships: "None" },
      p_note: "E2E: please name the board members (fixture).",
    });
    expect(supabase.writes).toEqual([]);
  });

  it("needs the declaration too", async () => {
    const { status } = await post({ ...sendBack, declaration: null });

    expect(status).toBe(400);
    expect(supabase.calls).toEqual([]);
  });
});

describe("withdrawing approval", () => {
  it("records who withdrew it and why", async () => {
    const { status } = await post({
      approve: false,
      reason: "E2E: new information (fixture)",
    });

    expect(status).toBe(200);
    expect(supabase.onlyCall("brief_withdraw_approval")).toMatchObject({
      p_actor_id: "reviewer-1",
      p_brief_id: "brief-1",
      p_reason: "E2E: new information (fixture)",
    });
    expect(supabase.writes).toEqual([]);
  });

  it("leaves the approval standing when it cannot be recorded", async () => {
    supabase.replies = [{ error: { code: "XX000", message: "E2E: down" } }];
    const { body, status } = await post({ approve: false });

    expect(status).toBe(500);
    expect(body.error).toMatch(/nothing was changed/);
  });

  it("words the withdrawal exactly as approved", () => {
    expect(
      formatWithdrawalMessage(
        "2026-12-10T12:00:00Z",
        "the caution about the board was edited.",
      ),
    ).toBe(
      "Approval withdrawn on December 10, 2026: the caution about the board was edited. The Brief is no longer published. The approved version is kept in the history.",
    );
  });
});

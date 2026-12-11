// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Second-reviewer approval of a SAVE Brief (F-4, F-5, F-7 and the
 * conflict-of-interest declaration). The reviewer approves the exact document
 * they saw; a changed Brief, an unaddressed concern, a missing declaration or
 * a declared conflict approves nothing. All data is a fictional E2E fixture.
 */

const mocks = vi.hoisted(() => {
  const state = {
    brief: null as Record<string, unknown> | null,
    live: null as {
      document: { cautions: string[]; externalChecks: { rows: unknown[] } };
      hash: string;
    } | null,
    session: {
      profile: { full_name: "E2E Second Reviewer", role: "reviewer" },
      user: { email: "second@example.test", id: "reviewer-2" },
    },
  };

  return {
    approveBriefAtomically: vi.fn(async () => undefined),
    ensureBriefVersion: vi.fn(async () => ({ id: "version-1", version: 1 })),
    sendBriefBackAtomically: vi.fn(async () => undefined),
    withdrawBriefApprovalAtomically: vi.fn(async () => ({
      revoked: true,
      wasPublished: false,
    })),
    requireClearDeclaration: vi.fn(async () => undefined),
    state,
    update: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/review", () => ({
  requireReviewerMutationAccess: async () => mocks.state.session,
}));
vi.mock("@/lib/brief-versions", () => {
  class ReviewActionError extends Error {}
  class BriefChangedError extends Error {}
  return {
    approveBriefAtomically: mocks.approveBriefAtomically,
    BriefChangedError,
    buildLiveBriefDocument: async () => mocks.state.live,
    ensureBriefVersion: mocks.ensureBriefVersion,
    ReviewActionError,
    sendBriefBackAtomically: mocks.sendBriefBackAtomically,
    withdrawBriefApprovalAtomically: mocks.withdrawBriefApprovalAtomically,
  };
});
vi.mock("@/lib/declarations", async () => {
  const shared = await import("@/lib/declaration-shared");
  return { ...shared, requireClearDeclaration: mocks.requireClearDeclaration };
});
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const single = async () => ({
        data:
          table === "donor_briefs"
            ? mocks.state.brief
            : { id: "app-1", status: "under_review" },
        error: null,
      });
      const chain = {
        eq: () => chain,
        limit: () => chain,
        maybeSingle: single,
        order: () => chain,
      };

      return {
        select: () => chain,
        update: (payload: unknown) => {
          mocks.update(table, payload);
          return { eq: async () => ({ error: null }) };
        },
      };
    },
  }),
}));

import { POST } from "@/app/api/brief/approve/route";
import {
  BRIEF_CHANGED_MESSAGE,
  CONCERNS_NOT_CONFIRMED_MESSAGE,
  CONCERN_WITHOUT_CAUTION_MESSAGE,
  formatWithdrawalMessage,
} from "@/lib/brief-review";
import { BriefChangedError, ReviewActionError } from "@/lib/brief-versions";
import { DeclaredConflictError } from "@/lib/declaration-shared";

const HASH = "a".repeat(64);
const declaration = {
  has_disqualifying_conflict: false,
  relationships: "None",
};
const concernRow = {
  label: "Website",
  result: "Potential concern",
  sentence: "E2E",
};

function post(body: Record<string, unknown>) {
  return new Request("http://localhost/api/brief/approve", {
    body: JSON.stringify({ application_id: "app-1", ...body }),
    method: "POST",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.brief = {
    application_id: "app-1",
    approved_by: null,
    approved_version_id: null,
    generated_actor_email: "author@example.test",
    generated_actor_id: "author-1",
    generated_actor_name: "E2E Author",
    generated_by: "author-1",
    id: "brief-1",
  };
  mocks.state.live = {
    document: { cautions: [], externalChecks: { rows: [] } },
    hash: HASH,
  };
});

describe("approving a SAVE Brief", () => {
  it("answers 409 and approves nothing when a newer version was recorded meanwhile (USA-380)", async () => {
    mocks.approveBriefAtomically.mockRejectedValueOnce(
      new BriefChangedError(
        "The Brief changed while it was being reviewed. Nothing was approved; reload it and review the new version.",
      ),
    );
    const response = await POST(
      post({ approve: true, content_hash: HASH, declaration }),
    );
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(409);
    expect(body.error).toMatch(/changed while it was being reviewed/);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("approves the version the reviewer saw and records the event", async () => {
    const response = await POST(
      post({ approve: true, content_hash: HASH, declaration }),
    );

    expect(response.status).toBe(200);
    expect(mocks.requireClearDeclaration).toHaveBeenCalledWith(
      expect.objectContaining({
        everyTime: true,
        role: "second_reviewer",
        stage: "brief_approval",
      }),
    );
    // The approval and its history event are one database transaction:
    // the route never updates the Brief directly.
    expect(mocks.approveBriefAtomically).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: expect.objectContaining({ id: "reviewer-2" }),
        briefId: "brief-1",
        expectedHash: HASH,
        versionId: "version-1",
      }),
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("reports a failed history write as a failure and leaves the Brief unchanged", async () => {
    mocks.approveBriefAtomically.mockRejectedValueOnce(
      new ReviewActionError(
        "The approval was not recorded, and the Brief is unchanged. E2E: simulated history-write failure",
      ),
    );
    const response = await POST(
      post({ approve: true, content_hash: HASH, declaration }),
    );

    expect(response.status).toBe(500);
    expect((await response.json()).error).toContain("the Brief is unchanged");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("approves nothing when the Brief changed while it was being reviewed (409)", async () => {
    const response = await POST(
      post({ approve: true, content_hash: "b".repeat(64), declaration }),
    );

    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe(BRIEF_CHANGED_MESSAGE);
    expect(BRIEF_CHANGED_MESSAGE).toBe(
      "The Brief changed while you were reviewing it. Reload and review it again.",
    );
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.ensureBriefVersion).not.toHaveBeenCalled();
  });

  it("approves nothing without a hash", async () => {
    const response = await POST(post({ approve: true, declaration }));

    expect(response.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses the author as their own second reviewer", async () => {
    mocks.state.brief = {
      ...mocks.state.brief,
      generated_by: "reviewer-2",
      generated_actor_id: "reviewer-2",
    };
    const response = await POST(
      post({ approve: true, content_hash: HASH, declaration }),
    );

    expect(response.status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("needs the declaration before anything is written", async () => {
    const response = await POST(post({ approve: true, content_hash: HASH }));

    expect(response.status).toBe(400);
    expect(mocks.ensureBriefVersion).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses a reviewer who declares a conflict (403) and approves nothing", async () => {
    mocks.requireClearDeclaration.mockRejectedValueOnce(
      new DeclaredConflictError(),
    );
    const response = await POST(
      post({ approve: true, content_hash: HASH, declaration }),
    );

    expect(response.status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.approveBriefAtomically).not.toHaveBeenCalled();
  });

  it("needs a caution for a potential concern (F-5)", async () => {
    mocks.state.live!.document.externalChecks.rows = [concernRow];
    const response = await POST(
      post({
        approve: true,
        concerns_addressed: true,
        content_hash: HASH,
        declaration,
      }),
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(CONCERN_WITHOUT_CAUTION_MESSAGE);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("needs the reviewer to confirm each concern is addressed (F-5)", async () => {
    mocks.state.live!.document.externalChecks.rows = [concernRow];
    mocks.state.live!.document.cautions = ["E2E caution (fixture)."];

    const unconfirmed = await POST(
      post({ approve: true, content_hash: HASH, declaration }),
    );
    expect(unconfirmed.status).toBe(400);
    expect((await unconfirmed.json()).error).toBe(
      CONCERNS_NOT_CONFIRMED_MESSAGE,
    );

    const confirmed = await POST(
      post({
        approve: true,
        concerns_addressed: true,
        content_hash: HASH,
        declaration,
      }),
    );
    expect(confirmed.status).toBe(200);
  });
});

describe("sending a Brief back", () => {
  it("records the reviewer's notes and the send-back declaration", async () => {
    const response = await POST(
      post({
        declaration,
        outcome: "changes_requested",
        review_note: "E2E: please name the board members (fixture).",
      }),
    );

    expect(response.status).toBe(200);
    expect(mocks.requireClearDeclaration).toHaveBeenCalledWith(
      expect.objectContaining({ stage: "brief_send_back" }),
    );
    expect(mocks.sendBriefBackAtomically).toHaveBeenCalledWith(
      expect.objectContaining({
        briefId: "brief-1",
        note: "E2E: please name the board members (fixture).",
        versionId: "version-1",
      }),
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("reports a failed history write and leaves the Brief unchanged", async () => {
    mocks.sendBriefBackAtomically.mockRejectedValueOnce(
      new ReviewActionError(
        "The send-back was not recorded, and the Brief is unchanged. E2E: simulated history-write failure",
      ),
    );
    const response = await POST(
      post({
        declaration,
        outcome: "changes_requested",
        review_note: "E2E: please name the board members (fixture).",
      }),
    );

    expect(response.status).toBe(500);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("withdrawing approval", () => {
  it("unpublishes, clears the approved version and records the reason", async () => {
    mocks.state.brief = {
      ...mocks.state.brief,
      approved_by: "reviewer-2",
      approved_version_id: "version-1",
    };
    const response = await POST(
      post({ approve: false, reason: "E2E: new information (fixture)" }),
    );

    expect(response.status).toBe(200);
    expect(mocks.withdrawBriefApprovalAtomically).toHaveBeenCalledWith(
      expect.objectContaining({
        briefId: "brief-1",
        reason: "E2E: new information (fixture)",
      }),
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("reports a failed history write and leaves the approval standing", async () => {
    mocks.state.brief = {
      ...mocks.state.brief,
      approved_by: "reviewer-2",
      approved_version_id: "version-1",
    };
    mocks.withdrawBriefApprovalAtomically.mockRejectedValueOnce(
      new ReviewActionError(
        "The approval could not be withdrawn, so nothing was changed. E2E: simulated history-write failure",
      ),
    );
    const response = await POST(
      post({ approve: false, reason: "E2E: new information (fixture)" }),
    );

    expect(response.status).toBe(500);
    expect((await response.json()).error).toContain("nothing was changed");
    expect(mocks.update).not.toHaveBeenCalled();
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

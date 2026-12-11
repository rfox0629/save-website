// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Every staff API route authenticates before anything else and answers a
 * refused caller with 401 (no session) or 403 (signed in, but not staff),
 * never 400. Clients and monitoring read the status: a refusal reported as
 * "bad input" hides who was refused, and a route that validated the body
 * first told an anonymous caller what a valid request looks like.
 *
 * The library functions are replaced by stand-ins that check access first,
 * exactly as the real ones do, so a route that relied on them to refuse the
 * caller (and reported it as a 400) fails here.
 */

const mocks = vi.hoisted(() => {
  type Session = { profile: { role: string } | null; user: { id: string } };
  const state: {
    previousAlignmentStatus: string | null;
    session: Session | null;
  } = { previousAlignmentStatus: null, session: null };

  const requireReviewerMutationAccess = vi.fn(async () => {
    if (!state.session) {
      throw new Error("Unauthorized");
    }

    const role = state.session.profile?.role;

    if (role !== "admin" && role !== "reviewer") {
      throw new Error("Forbidden");
    }

    return state.session;
  });

  // A stand-in for a library function: checks access first, like the real one.
  const staffAction = (result: unknown = undefined) =>
    vi.fn(async () => {
      await requireReviewerMutationAccess();
      return result;
    });

  return {
    requireReviewerMutationAccess,
    staffAction,
    state,
    actions: {
      assignReviewer: staffAction(),
      createDiligenceEngagement: staffAction(),
      createReviewerNote: staffAction(),
      createRoadmapItem: staffAction(),
      createVoiceAlignmentRequest: staffAction({
        inviteUrl: "https://example.test/voice-alignment/x",
        request: {},
      }),
      generateReviewerSummary: staffAction({}),
      generateVoiceAlignmentSummary: staffAction({
        state: "generated",
        summary: {},
      }),
      recordVoiceAlignmentSummary: staffAction({
        previousStatus: null,
        revoked: false,
        statusChanged: true,
        wasPublished: false,
      }),
      markDocumentReviewed: staffAction(),
      overrideCategoryScore: staffAction(),
      recordInquiryDecision: staffAction(),
      recordSaveDecision: staffAction(),
      resolveRiskFlag: staffAction(),
      revokeBriefApprovalForMaterialChange: staffAction({ revoked: false }),
      saveExternalCheck: staffAction(),
      setFindingsShared: staffAction(),
      setOwnDisplayName: staffAction(),
      setRelationalDiligenceException: staffAction(),
      updateApplicationStatus: staffAction(),
      updateDiligenceEngagement: staffAction(),
      updateRoadmapItem: staffAction(),
    },
    adminUpdate: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/review", () => ({
  assignReviewer: mocks.actions.assignReviewer,
  createReviewerNote: mocks.actions.createReviewerNote,
  markDocumentReviewed: mocks.actions.markDocumentReviewed,
  overrideCategoryScore: mocks.actions.overrideCategoryScore,
  recordInquiryDecision: mocks.actions.recordInquiryDecision,
  requireReviewerMutationAccess: mocks.requireReviewerMutationAccess,
  resolveRiskFlag: mocks.actions.resolveRiskFlag,
  saveExternalCheck: mocks.actions.saveExternalCheck,
  updateApplicationStatus: mocks.actions.updateApplicationStatus,
}));
vi.mock("@/lib/decision", () => ({
  recordSaveDecision: mocks.actions.recordSaveDecision,
}));
vi.mock("@/lib/diligence", () => ({
  createDiligenceEngagement: mocks.actions.createDiligenceEngagement,
  setRelationalDiligenceException:
    mocks.actions.setRelationalDiligenceException,
  updateDiligenceEngagement: mocks.actions.updateDiligenceEngagement,
}));
vi.mock("@/lib/roadmap", () => ({
  createRoadmapItem: mocks.actions.createRoadmapItem,
  setFindingsShared: mocks.actions.setFindingsShared,
  updateRoadmapItem: mocks.actions.updateRoadmapItem,
}));
vi.mock("@/lib/voice-alignment", () => ({
  createVoiceAlignmentRequest: mocks.actions.createVoiceAlignmentRequest,
  generateVoiceAlignmentSummary: mocks.actions.generateVoiceAlignmentSummary,
  recordVoiceAlignmentSummary: mocks.actions.recordVoiceAlignmentSummary,
}));
vi.mock("@/lib/brief-versions", () => {
  class ReviewActionError extends Error {}
  class BriefChangedError extends Error {}
  return { BriefChangedError, ReviewActionError };
});
vi.mock("@/lib/ai/reviewerSummary", () => ({
  generateReviewerSummary: mocks.actions.generateReviewerSummary,
}));
vi.mock("@/lib/brief-approval", () => ({
  revokeBriefApprovalForMaterialChange:
    mocks.actions.revokeBriefApprovalForMaterialChange,
}));
vi.mock("@/lib/staff-profile", () => ({
  setOwnDisplayName: mocks.actions.setOwnDisplayName,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: mocks.state.previousAlignmentStatus
              ? { status: mocks.state.previousAlignmentStatus }
              : null,
            error: null,
          }),
        }),
      }),
      update: (payload: unknown) => {
        mocks.adminUpdate(payload);
        return { eq: async () => ({ error: null }) };
      },
    }),
  }),
}));

// Each route types its own params; the table calls them all the same way.
type RouteModule = {
  POST: (request: Request, context: never) => Promise<Response>;
};

const APP = "app-1";

const ROUTES: Array<{
  name: string;
  load: () => Promise<RouteModule>;
  params: Record<string, string>;
}> = [
  {
    name: "applications/[id]/ai-summary",
    load: () => import("@/app/api/applications/[id]/ai-summary/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/assign-reviewer",
    load: () => import("@/app/api/applications/[id]/assign-reviewer/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/decision",
    load: () => import("@/app/api/applications/[id]/decision/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/diligence",
    load: () => import("@/app/api/applications/[id]/diligence/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/diligence/[engagementId]",
    load: () =>
      import("@/app/api/applications/[id]/diligence/[engagementId]/route"),
    params: { engagementId: "eng-1", id: APP },
  },
  {
    name: "applications/[id]/documents/[documentId]/review",
    load: () =>
      import("@/app/api/applications/[id]/documents/[documentId]/review/route"),
    params: { documentId: "doc-1", id: APP },
  },
  {
    name: "applications/[id]/external-checks",
    load: () => import("@/app/api/applications/[id]/external-checks/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/flags/[flagId]/resolve",
    load: () =>
      import("@/app/api/applications/[id]/flags/[flagId]/resolve/route"),
    params: { flagId: "flag-1", id: APP },
  },
  {
    name: "applications/[id]/inquiry-decision",
    load: () => import("@/app/api/applications/[id]/inquiry-decision/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/notes",
    load: () => import("@/app/api/applications/[id]/notes/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/roadmap",
    load: () => import("@/app/api/applications/[id]/roadmap/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/roadmap/[itemId]",
    load: () => import("@/app/api/applications/[id]/roadmap/[itemId]/route"),
    params: { id: APP, itemId: "item-1" },
  },
  {
    name: "applications/[id]/scores/override",
    load: () => import("@/app/api/applications/[id]/scores/override/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/status",
    load: () => import("@/app/api/applications/[id]/status/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/voice-alignment/requests",
    load: () =>
      import("@/app/api/applications/[id]/voice-alignment/requests/route"),
    params: { id: APP },
  },
  {
    name: "applications/[id]/voice-alignment/summary",
    load: () =>
      import("@/app/api/applications/[id]/voice-alignment/summary/route"),
    params: { id: APP },
  },
  {
    name: "organizations/[id]/library-visibility",
    load: () => import("@/app/api/organizations/[id]/library-visibility/route"),
    params: { id: "org-1" },
  },
  {
    name: "profile/display-name",
    load: () => import("@/app/api/profile/display-name/route"),
    params: {},
  },
];

function post(body: unknown = {}) {
  return new Request("http://127.0.0.1/api/test", {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
}

function actionCalls() {
  return Object.values(mocks.actions).reduce(
    (total, action) => total + action.mock.calls.length,
    0,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.session = null;
  mocks.state.previousAlignmentStatus = null;
});

describe.each(ROUTES)("POST /api/$name", ({ load, params }) => {
  it("answers a caller with no session 401, before reading the request", async () => {
    const { POST } = await load();
    const response = await POST(post(), { params } as never);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(actionCalls()).toBe(0);
    expect(mocks.adminUpdate).not.toHaveBeenCalled();
  });

  it("answers a ministry session 403", async () => {
    mocks.state.session = {
      profile: { role: "ministry" },
      user: { id: "ministry-1" },
    };
    const { POST } = await load();
    const response = await POST(post(), { params } as never);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Forbidden" });
    expect(actionCalls()).toBe(0);
    expect(mocks.adminUpdate).not.toHaveBeenCalled();
  });

  it("answers a donor session 403", async () => {
    mocks.state.session = { profile: { role: "donor" }, user: { id: "d-1" } };
    const { POST } = await load();
    const response = await POST(post(), { params } as never);

    expect(response.status).toBe(403);
    expect(actionCalls()).toBe(0);
  });
});

describe("refusals inside a staff route", () => {
  it("answers a reviewer 403 on the admin-only library listing", async () => {
    mocks.state.session = {
      profile: { role: "reviewer" },
      user: { id: "reviewer-1" },
    };
    const { POST } =
      await import("@/app/api/organizations/[id]/library-visibility/route");
    const response = await POST(post({ visible: true }), {
      params: { id: "org-1" },
    });

    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/administrator/);
    expect(mocks.adminUpdate).not.toHaveBeenCalled();
  });

  it("still answers invalid input from staff with 400", async () => {
    mocks.state.session = { profile: { role: "admin" }, user: { id: "a-1" } };
    const { POST } =
      await import("@/app/api/applications/[id]/inquiry-decision/route");
    const response = await POST(post({ action: "publish" }), {
      params: { id: APP },
    });

    expect(response.status).toBe(400);
    expect(mocks.actions.recordInquiryDecision).not.toHaveBeenCalled();
  });

  it("saves the synthesis and withdraws approval together when the status changes (F-7, USA-380)", async () => {
    mocks.state.session = { profile: { role: "admin" }, user: { id: "a-1" } };
    const summary = { alignment_status: "misaligned" };
    mocks.actions.generateVoiceAlignmentSummary.mockImplementationOnce(
      async () => {
        await mocks.requireReviewerMutationAccess();
        return { state: "generated", summary };
      },
    );
    mocks.actions.recordVoiceAlignmentSummary.mockImplementationOnce(
      async () => {
        await mocks.requireReviewerMutationAccess();
        return {
          previousStatus: "aligned",
          revoked: true,
          statusChanged: true,
          wasPublished: true,
        };
      },
    );
    const { POST } =
      await import("@/app/api/applications/[id]/voice-alignment/summary/route");
    const response = await POST(post(), { params: { id: APP } });
    const body = (await response.json()) as { revoked: boolean };

    expect(response.status).toBe(200);
    expect(body.revoked).toBe(true);
    // The AI call first, then ONE atomic save; no separate withdrawal call.
    expect(mocks.actions.generateVoiceAlignmentSummary).toHaveBeenCalledOnce();
    expect(mocks.actions.recordVoiceAlignmentSummary).toHaveBeenCalledWith(
      APP,
      summary,
    );
    expect(
      mocks.actions.generateVoiceAlignmentSummary.mock.invocationCallOrder[0],
    ).toBeLessThan(
      mocks.actions.recordVoiceAlignmentSummary.mock.invocationCallOrder[0],
    );
    expect(
      mocks.actions.revokeBriefApprovalForMaterialChange,
    ).not.toHaveBeenCalled();
    expect(mocks.adminUpdate).not.toHaveBeenCalled();
  });

  it("reports the Brief left approved when a new synthesis keeps the same status (F-7)", async () => {
    mocks.state.session = { profile: { role: "admin" }, user: { id: "a-1" } };
    mocks.actions.generateVoiceAlignmentSummary.mockImplementationOnce(
      async () => {
        await mocks.requireReviewerMutationAccess();
        return { state: "generated", summary: { alignment_status: "aligned" } };
      },
    );
    mocks.actions.recordVoiceAlignmentSummary.mockImplementationOnce(
      async () => ({
        previousStatus: "aligned",
        revoked: false,
        statusChanged: false,
        wasPublished: false,
      }),
    );
    const { POST } =
      await import("@/app/api/applications/[id]/voice-alignment/summary/route");
    const response = await POST(post(), { params: { id: APP } });
    const body = (await response.json()) as { revoked: boolean };

    expect(response.status).toBe(200);
    expect(body.revoked).toBe(false);
    expect(
      mocks.actions.revokeBriefApprovalForMaterialChange,
    ).not.toHaveBeenCalled();
  });

  it("answers 500 and writes nothing else when the atomic save fails (USA-380)", async () => {
    mocks.state.session = { profile: { role: "admin" }, user: { id: "a-1" } };
    const { ReviewActionError } = await import("@/lib/brief-versions");
    mocks.actions.generateVoiceAlignmentSummary.mockImplementationOnce(
      async () => ({
        state: "generated",
        summary: { alignment_status: "misaligned" },
      }),
    );
    mocks.actions.recordVoiceAlignmentSummary.mockRejectedValueOnce(
      new ReviewActionError(
        "The Voice Alignment synthesis was not saved, and the Brief is unchanged. E2E: simulated history-write failure",
      ),
    );
    const { POST } =
      await import("@/app/api/applications/[id]/voice-alignment/summary/route");
    const response = await POST(post(), { params: { id: APP } });
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(500);
    expect(body.error).toMatch(/not saved, and the Brief is unchanged/);
    expect(
      mocks.actions.revokeBriefApprovalForMaterialChange,
    ).not.toHaveBeenCalled();
    expect(mocks.adminUpdate).not.toHaveBeenCalled();
  });

  it("answers 409 when the Brief changed while the synthesis was being saved", async () => {
    mocks.state.session = { profile: { role: "admin" }, user: { id: "a-1" } };
    const { BriefChangedError } = await import("@/lib/brief-versions");
    mocks.actions.generateVoiceAlignmentSummary.mockImplementationOnce(
      async () => ({
        state: "generated",
        summary: { alignment_status: "aligned" },
      }),
    );
    mocks.actions.recordVoiceAlignmentSummary.mockRejectedValueOnce(
      new BriefChangedError(
        "The Brief changed while the synthesis was being saved. Nothing was saved; try again.",
      ),
    );
    const { POST } =
      await import("@/app/api/applications/[id]/voice-alignment/summary/route");
    const response = await POST(post(), { params: { id: APP } });

    expect(response.status).toBe(409);
  });

  it("saves nothing when the AI call fails", async () => {
    mocks.state.session = { profile: { role: "admin" }, user: { id: "a-1" } };
    mocks.actions.generateVoiceAlignmentSummary.mockRejectedValueOnce(
      new Error("The AI service did not return a voice alignment summary."),
    );
    const { POST } =
      await import("@/app/api/applications/[id]/voice-alignment/summary/route");
    const response = await POST(post(), { params: { id: APP } });

    expect(response.status).toBe(400);
    expect(mocks.actions.recordVoiceAlignmentSummary).not.toHaveBeenCalled();
  });

  it("saves nothing when too few responses leave no new synthesis", async () => {
    mocks.state.session = { profile: { role: "admin" }, user: { id: "a-1" } };
    mocks.actions.generateVoiceAlignmentSummary.mockImplementationOnce(
      async () => {
        await mocks.requireReviewerMutationAccess();
        return {
          externalCount: 0,
          internalCount: 0,
          minimumExternal: 2,
          minimumInternal: 2,
          state: "insufficient_data",
          summary: null,
        };
      },
    );
    const { POST } =
      await import("@/app/api/applications/[id]/voice-alignment/summary/route");
    const response = await POST(post(), { params: { id: APP } });

    expect(response.status).toBe(200);
    expect(mocks.actions.recordVoiceAlignmentSummary).not.toHaveBeenCalled();
    expect(
      mocks.actions.revokeBriefApprovalForMaterialChange,
    ).not.toHaveBeenCalled();
  });

  it("leaves the Brief approved when the AI reviewer summary is regenerated (F-7)", async () => {
    mocks.state.session = { profile: { role: "admin" }, user: { id: "a-1" } };
    const { POST } =
      await import("@/app/api/applications/[id]/ai-summary/route");
    const response = await POST(post(), { params: { id: APP } });

    expect(response.status).toBe(200);
    expect(mocks.actions.generateReviewerSummary).toHaveBeenCalledOnce();
    expect(
      mocks.actions.revokeBriefApprovalForMaterialChange,
    ).not.toHaveBeenCalled();
  });

  it("lets staff through to the action", async () => {
    mocks.state.session = { profile: { role: "admin" }, user: { id: "a-1" } };
    const { POST } = await import("@/app/api/applications/[id]/notes/route");
    const response = await POST(post({ note: "E2E fixture note" }), {
      params: { id: APP },
    });

    expect(response.status).toBe(200);
    expect(mocks.actions.createReviewerNote).toHaveBeenCalledOnce();
  });
});

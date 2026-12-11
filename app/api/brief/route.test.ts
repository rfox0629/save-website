// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Saving a SAVE Brief (USA-380). An author's edit, its version and any
 * withdrawal of approval are ONE database transaction (brief_save_edit): the
 * route never updates the Brief row directly, so a failed history write or a
 * concurrent approval cannot leave an outdated Brief approved. All data is a
 * fictional E2E fixture.
 */

const mocks = vi.hoisted(() => {
  const state = {
    brief: null as Record<string, unknown> | null,
    latestVersion: null as { content_hash: string; id: string } | null,
  };

  return {
    buildLiveBriefDocument: vi.fn(async () => ({
      document: { fixture: true },
      hash: "b".repeat(64),
    })),
    insert: vi.fn(),
    requireClearDeclaration: vi.fn(async () => undefined),
    saveBriefEditAtomically: vi.fn(async () => ({
      revoked: false,
      version: 2,
      versionId: "version-2",
      wasPublished: false,
    })),
    state,
    update: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: () => new Headers({ origin: "https://example.test" }),
}));
vi.mock("@/lib/review", () => ({
  requireReviewerMutationAccess: async () => ({
    profile: { full_name: "E2E Author", role: "reviewer" },
    user: { email: "author@example.test", id: "author-1" },
  }),
}));
vi.mock("@/lib/brief-versions", () => {
  class ReviewActionError extends Error {}
  class BriefChangedError extends Error {}
  return {
    BriefChangedError,
    buildLiveBriefDocument: mocks.buildLiveBriefDocument,
    getLatestBriefVersion: async () => mocks.state.latestVersion,
    ReviewActionError,
    saveBriefEditAtomically: mocks.saveBriefEditAtomically,
    withdrawBriefApprovalAtomically: vi.fn(),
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
            : table === "organizations"
              ? { legal_name: "E2E Fixture Ministry" }
              : {
                  decision: null,
                  id: "app-1",
                  organization_id: "org-1",
                  status: "under_review",
                },
        error: null,
      });
      const chain = {
        eq: () => chain,
        limit: () => chain,
        maybeSingle: single,
        order: () => chain,
      };

      return {
        insert: (payload: Record<string, unknown>) => {
          mocks.insert(table, payload);
          return {
            select: () => ({
              single: async () => ({
                data: { ...payload, id: "brief-new" },
                error: null,
              }),
            }),
          };
        },
        select: () => chain,
        update: (payload: unknown) => {
          mocks.update(table, payload);
          return {
            eq: () => ({ select: () => ({ single: async () => ({}) }) }),
          };
        },
      };
    },
  }),
}));

import { POST } from "@/app/api/brief/route";
import { BriefChangedError, ReviewActionError } from "@/lib/brief-versions";

const declaration = {
  has_disqualifying_conflict: false,
  relationships: "None",
};

function post(body: Record<string, unknown>) {
  return new Request("http://localhost/api/brief", {
    body: JSON.stringify({
      application_id: "app-1",
      cautions: [],
      commendations: ["E2E fixture commendation"],
      declaration,
      headline: "E2E fixture headline",
      include_voice_alignment: false,
      ministry_description: "E2E fixture description",
      recommendation_level: "Recommended",
      ...body,
    }),
    method: "POST",
  });
}

const approvedBrief = {
  application_id: "app-1",
  approved_by: "reviewer-2",
  approved_version_id: "version-1",
  cautions: [],
  commendations: ["E2E fixture commendation"],
  generated_actor_id: "author-1",
  generated_at: "2026-12-01T00:00:00.000Z",
  generated_by: "author-1",
  headline: "E2E fixture headline",
  id: "brief-1",
  include_voice_alignment: false,
  ministry_description: "E2E fixture description",
  published: true,
  published_at: "2026-12-02T00:00:00.000Z",
  recommendation_level: "Recommended",
  slug: "e2e-fixture",
  voice_alignment_statement: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.brief = { ...approvedBrief };
  mocks.state.latestVersion = { content_hash: "a".repeat(64), id: "version-1" };
});

describe("saving an approved, published Brief (USA-380)", () => {
  it("saves a material edit, its version and the withdrawal in one call, built on the version read", async () => {
    mocks.saveBriefEditAtomically.mockResolvedValueOnce({
      revoked: true,
      version: 2,
      versionId: "version-2",
      wasPublished: true,
    });
    const response = await POST(
      post({ headline: "E2E fixture headline, changed", published: true }),
    );
    const body = (await response.json()) as {
      published: boolean;
      public_url: string | null;
      revocation: { changed: string[]; wasPublished: boolean } | null;
    };

    expect(response.status).toBe(200);
    expect(mocks.saveBriefEditAtomically).toHaveBeenCalledOnce();
    expect(mocks.saveBriefEditAtomically).toHaveBeenCalledWith(
      expect.objectContaining({
        briefId: "brief-1",
        expectedVersionId: "version-1",
        hash: "b".repeat(64),
        reason: "donor-facing content changed (headline)",
      }),
    );
    const call = mocks.saveBriefEditAtomically.mock.calls[0] as unknown as [
      { fields: Record<string, unknown> },
    ];
    // The edit is never published: the changed wording was not approved.
    expect(call[0].fields.published).toBe(false);
    expect(call[0].fields).not.toHaveProperty("application_id");
    expect(call[0].fields).not.toHaveProperty("approved_by");
    // The document is built from the edited fields, before anything is saved.
    expect(mocks.buildLiveBriefDocument).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ headline: "E2E fixture headline, changed" }),
    );
    // Nothing else writes the Brief.
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(body.published).toBe(false);
    expect(body.public_url).toBeNull();
    expect(body.revocation).toMatchObject({
      changed: ["headline"],
      wasPublished: true,
    });
  });

  it("answers 500 and changes nothing else when the transaction fails (simulated history-write failure)", async () => {
    mocks.saveBriefEditAtomically.mockRejectedValueOnce(
      new ReviewActionError(
        "The Brief was not saved, and nothing was changed. E2E: simulated history-write failure",
      ),
    );
    const response = await POST(
      post({ headline: "E2E fixture headline, changed" }),
    );
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(500);
    expect(body.error).toMatch(/not saved, and nothing was changed/);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("answers 409 when another change recorded a version meanwhile", async () => {
    mocks.saveBriefEditAtomically.mockRejectedValueOnce(
      new BriefChangedError(
        "The Brief changed while it was being saved. Nothing was saved; reload it and try again.",
      ),
    );
    const response = await POST(
      post({ headline: "E2E fixture headline, changed" }),
    );

    expect(response.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses to publish an edit, before anything is saved", async () => {
    mocks.state.brief = { ...approvedBrief, published: false };
    const response = await POST(
      post({ headline: "E2E fixture headline, changed", published: true }),
    );

    expect(response.status).toBe(400);
    expect(mocks.saveBriefEditAtomically).not.toHaveBeenCalled();
  });
});

describe("saving a first draft", () => {
  it("inserts the Brief, then records its first version through the same function", async () => {
    mocks.state.brief = null;
    mocks.state.latestVersion = null;
    const response = await POST(post({}));

    expect(response.status).toBe(200);
    expect(mocks.insert).toHaveBeenCalledWith(
      "donor_briefs",
      expect.objectContaining({ published: false }),
    );
    expect(mocks.saveBriefEditAtomically).toHaveBeenCalledWith(
      expect.objectContaining({
        briefId: "brief-new",
        expectedVersionId: null,
        fields: {},
        reason: "First draft",
      }),
    );
  });
});

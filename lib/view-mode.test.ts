import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Staff can look at the donor library as a donor sees it, and nothing else.
 * There is no staff preview of a ministry's portal: the sample ministry it
 * showed was removed, so a "ministry" value in the cookie (left from before,
 * or set by hand) must not put a staff member in the ministry's view.
 */

const state = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  profile: null as Record<string, unknown> | null,
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) =>
      name === "save_view_mode" && state.cookie !== undefined
        ? { name, value: state.cookie }
        : undefined,
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: { email: "fixture@example.test", id: "user-1" } },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: state.profile }) }),
      }),
    }),
  }),
}));

import { getViewerContext } from "@/lib/view-mode";

function signedInAs(role: string, organizationId: string | null = null) {
  state.profile = {
    deactivated_at: null,
    organization_id: organizationId,
    role,
  };
}

describe("getViewerContext view mode", () => {
  beforeEach(() => {
    state.cookie = undefined;
    state.profile = null;
  });

  it.each(["admin", "reviewer"])(
    "keeps a %s in the staff workspace when the cookie says ministry",
    async (role) => {
      signedInAs(role);
      state.cookie = "ministry";

      const viewer = await getViewerContext();

      expect(viewer.canPreview).toBe(true);
      expect(viewer.currentViewMode).toBe("admin");
    },
  );

  it("lets staff look at the donor library as a donor", async () => {
    signedInAs("admin");
    state.cookie = "donor";

    expect((await getViewerContext()).currentViewMode).toBe("donor");
  });

  it("treats a missing or unknown cookie as the staff workspace", async () => {
    signedInAs("reviewer");
    expect((await getViewerContext()).currentViewMode).toBe("admin");

    state.cookie = "anything";
    expect((await getViewerContext()).currentViewMode).toBe("admin");
  });

  it("still puts a ministry's own account in its ministry view", async () => {
    signedInAs("ministry", "org-1");
    state.cookie = "admin";

    const viewer = await getViewerContext();

    expect(viewer.canPreview).toBe(false);
    expect(viewer.currentViewMode).toBe("ministry");
    expect(viewer.organizationId).toBe("org-1");
  });

  it("still puts a donor in the donor view", async () => {
    signedInAs("donor");
    state.cookie = "ministry";

    const viewer = await getViewerContext();

    expect(viewer.canPreview).toBe(false);
    expect(viewer.currentViewMode).toBe("donor");
  });
});

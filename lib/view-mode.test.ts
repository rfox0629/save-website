// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Staff can look at the donor library as a donor sees it, and nothing else.
 * There is no staff preview of a ministry's portal: the sample ministry it
 * showed was removed, so a "ministry" value in the cookie (left from before,
 * or set by hand) must not put a staff member in the ministry's view.
 */

const state = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) =>
      name === "save_view_mode" && state.cookie !== undefined
        ? { name, value: state.cookie }
        : undefined,
  }),
  headers: () => new Headers(),
}));
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

import { supabase } from "@/lib/supabase.fixture";
import { getViewerContext } from "@/lib/view-mode";

describe("getViewerContext view mode", () => {
  beforeEach(() => {
    state.cookie = undefined;
    supabase.reset();
  });

  it.each(["admin", "reviewer"] as const)(
    "keeps a %s in the staff workspace when the cookie says ministry",
    async (role) => {
      supabase.signInAs(role);
      state.cookie = "ministry";

      const viewer = await getViewerContext();

      expect(viewer.canPreview).toBe(true);
      expect(viewer.currentViewMode).toBe("admin");
    },
  );

  it("lets staff look at the donor library as a donor", async () => {
    supabase.signInAs("admin");
    state.cookie = "donor";

    expect((await getViewerContext()).currentViewMode).toBe("donor");
  });

  it("shows staff no donor library before they have finished signing in", async () => {
    supabase.signInAs("admin", { level: "aal1" });
    state.cookie = "donor";

    const viewer = await getViewerContext();

    expect(viewer.canPreview).toBe(false);
    expect(viewer.currentViewMode).toBe("admin");
  });

  it("treats a missing or unknown cookie as the staff workspace", async () => {
    supabase.signInAs("reviewer");
    expect((await getViewerContext()).currentViewMode).toBe("admin");

    state.cookie = "anything";
    expect((await getViewerContext()).currentViewMode).toBe("admin");
  });

  it("still puts a ministry's own account in its ministry view", async () => {
    supabase.signInAs("ministry");
    state.cookie = "admin";

    const viewer = await getViewerContext();

    expect(viewer.canPreview).toBe(false);
    expect(viewer.currentViewMode).toBe("ministry");
    expect(viewer.organizationId).toBe("org-1");
  });

  it("still puts a donor in the donor view", async () => {
    supabase.signInAs("donor");
    state.cookie = "ministry";

    const viewer = await getViewerContext();

    expect(viewer.canPreview).toBe(false);
    expect(viewer.currentViewMode).toBe("donor");
  });
});

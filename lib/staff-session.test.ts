// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  requireAdminPageAccess,
  requireReviewerPageAccess,
} from "@/lib/review";
import { getSignedInProfile } from "@/lib/staff-session";
import { supabase } from "@/lib/supabase.fixture";

/**
 * What staff do before anything opens: set up an authenticator, give a code
 * for each sign-in, accept the confidentiality rules. Ministries and donors
 * are never asked. The API routes' answers are in app/api/staff-routes.test.ts.
 */

const request = vi.hoisted(() => ({ path: "/applications/app-1?tab=checks" }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: () => new Headers({ "x-save-path": request.path }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`to ${path}`);
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

const step = async () => (await getSignedInProfile())?.staffStep;

beforeEach(() => {
  request.path = "/applications/app-1?tab=checks";
  supabase.reset();
});

beforeEach(() => vi.stubEnv("STAFF_TWO_STEP_SIGN_IN", "required"));
afterEach(() => vi.unstubAllEnvs());

describe("what a person still has to do", () => {
  it.each(["admin", "reviewer"] as const)("a %s, in order", async (role) => {
    const profile = { confidentiality_version: "an earlier version" };

    supabase.signInAs(role, { authenticators: 0, level: "aal1", profile });
    expect(await step()).toBe("enroll");
    supabase.signInAs(role, { level: "aal1", profile });
    expect(await step()).toBe("verify");
    supabase.signInAs(role, { profile });
    expect(await step()).toBe("acknowledge");
    supabase.signInAs(role);
    expect(await step()).toBeNull();
  });

  describe.each([undefined, "", "optional"])(
    "while the setting is %j, so optional",
    (setting) => {
      beforeEach(() => vi.stubEnv("STAFF_TWO_STEP_SIGN_IN", setting));

      it.each(["admin", "reviewer"] as const)(
        "a %s without an authenticator signs in with a password, and still accepts the rules",
        async (role) => {
          const nothingSetUp = { authenticators: 0, level: "aal1" };

          supabase.signInAs(role, {
            ...nothingSetUp,
            profile: { confidentiality_version: null },
          });
          expect(await step()).toBe("acknowledge");
          supabase.signInAs(role, nothingSetUp);
          expect(await step()).toBeNull();
        },
      );

      it("whoever has one still gives a code", async () => {
        supabase.signInAs("admin", { level: "aal1" });

        expect(await step()).toBe("verify");
      });

      it("a closed account stays closed, and a reviewer is no administrator", async () => {
        supabase.signInAs("admin", {
          authenticators: 0,
          level: "aal1",
          profile: { deactivated_at: "2026-12-01T00:00:00Z" },
        });
        await expect(requireAdminPageAccess()).rejects.toThrow(
          "to /access-pending",
        );
        supabase.signInAs("reviewer", { authenticators: 0, level: "aal1" });
        await expect(requireAdminPageAccess()).rejects.toThrow("to /dashboard");
      });
    },
  );

  it.each(["Optional", " optional", "false", "0", "off", "required"])(
    "the setting %j makes it mandatory",
    async (value) => {
      vi.stubEnv("STAFF_TWO_STEP_SIGN_IN", value);
      supabase.signInAs("admin", { authenticators: 0, level: "aal1" });

      expect(await step()).toBe("enroll");
    },
  );

  it.each(["donor", "ministry"] as const)("a %s, nothing", async (role) => {
    supabase.signInAs(role, { authenticators: 0, level: "aal1" });

    expect(await step()).toBeNull();
  });
});

describe("a staff page", () => {
  it.each([
    ["every staff page", requireReviewerPageAccess],
    ["an administrator's page", requireAdminPageAccess],
  ])("%s asks for the code, then goes on to the page", async (_name, guard) => {
    supabase.signInAs("admin", { level: "aal1" });

    await expect(guard()).rejects.toThrow(
      `to /staff-access?next=${encodeURIComponent(request.path)}`,
    );
    supabase.signInAs("admin");
    await expect(guard()).resolves.toMatchObject({
      profile: { role: "admin" },
    });
  });

  it("goes on to nothing outside SAVE", async () => {
    supabase.signInAs("admin", { level: "aal1" });
    request.path = "//evil.example.test";

    await expect(requireReviewerPageAccess()).rejects.toThrow(
      /^to \/staff-access$/,
    );
  });

  it("turns a closed account away before it asks for anything", async () => {
    supabase.signInAs("admin", {
      authenticators: 0,
      level: "aal1",
      profile: { deactivated_at: "2026-12-01T00:00:00Z" },
    });

    await expect(requireReviewerPageAccess()).rejects.toThrow(
      "to /access-pending",
    );
  });
});

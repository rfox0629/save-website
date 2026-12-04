// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Registration that fails after the account is created (here, an EIN that is
 * already registered) must undo it: no auth user left without a profile, the
 * browser signed out of the removed account, and a plain message instead of
 * the database's error.
 */

const mocks = vi.hoisted(() => {
  const calls: string[] = [];
  const respond = (error: unknown, data: unknown = null) =>
    Promise.resolve({ data, error });
  const duplicateEin = {
    code: "23505",
    message:
      'duplicate key value violates unique constraint "organizations_ein_key"',
  };

  const admin = {
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          calls.push(`delete user ${id}`);
          return { data: null, error: null };
        },
      },
    },
    from(table: string) {
      return {
        delete: () => ({
          eq: (...args: unknown[]) => {
            calls.push(`delete ${table} ${String(args[1])}`);
            return respond(null);
          },
        }),
        insert: () => {
          calls.push(`insert ${table}`);
          const error = table === "organizations" ? duplicateEin : null;
          return Object.assign(respond(error), {
            select: () => ({ single: () => respond(error) }),
          });
        },
        select: () => ({
          eq: () => ({ maybeSingle: () => respond(null) }),
        }),
      };
    },
  };

  const session = {
    auth: {
      signInWithPassword: async () => ({ error: null }),
      signOut: async () => {
        calls.push("sign out");
        return { error: null };
      },
      signUp: async () => ({
        data: {
          session: { access_token: "fixture" },
          user: { id: "user-new", identities: [{ id: "identity-1" }] },
        },
        error: null,
      }),
    },
  };

  return { admin, calls, session };
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => mocks.session }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => mocks.admin,
}));
// The service-role client used to be built here directly.
vi.mock("@supabase/supabase-js", () => ({ createClient: () => mocks.admin }));

import { register } from "@/app/actions/auth";

let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mocks.calls.length = 0;
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  logged.mockRestore();
});

describe("register, when the organisation cannot be saved", () => {
  it("removes the new account, signs the browser out, and explains plainly", async () => {
    const result = await register({
      ein: "12-3456789",
      email: "unit-fixture@example.test",
      organizationLegalName: "Unit fixture ministry",
      password: "fixture-password",
    });

    expect(result.error).toMatch(/^We couldn't finish creating your account/);
    expect(result.error).not.toMatch(/duplicate|constraint/i);
    expect(mocks.calls).toEqual([
      "insert organizations",
      "delete user user-new",
      "sign out",
    ]);
  });
});

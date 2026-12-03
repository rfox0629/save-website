import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EMAIL_IN_USE_MESSAGE,
  provisionMinistry,
  REGISTRATION_FAILED_MESSAGE,
} from "@/lib/registration";

/**
 * A registration either creates the organisation, the ministry profile and
 * the application together, or leaves nothing behind: no auth user without a
 * profile, no organisation without anyone in it. The ministry never sees a
 * database error.
 */

type Step = "application" | "organization" | "profile";

const TABLE_STEP: Record<string, Step> = {
  applications: "application",
  organizations: "organization",
  profiles: "profile",
};

const DATABASE_ERRORS: Record<Step, { code: string; message: string }> = {
  application: { code: "23503", message: "insert or update violates FK" },
  organization: {
    code: "23505",
    message:
      'duplicate key value violates unique constraint "organizations_ein_key"',
  },
  profile: { code: "23505", message: 'duplicate key "profiles_pkey"' },
};

function fakeAdmin(
  options: {
    fail?: Step;
    profileExists?: boolean;
    profileLookupFails?: boolean;
  } = {},
) {
  const calls: string[] = [];
  const respond = (error: unknown, data: unknown = null) =>
    Promise.resolve({ data, error });

  const admin = {
    auth: {
      admin: {
        deleteUser: vi.fn(async (id: string) => {
          calls.push(`delete user ${id}`);
          return { data: null, error: null };
        }),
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
          const error =
            options.fail === TABLE_STEP[table]
              ? DATABASE_ERRORS[options.fail]
              : null;

          return Object.assign(respond(error), {
            select: () => ({
              single: () => respond(error, error ? null : { id: "org-new" }),
            }),
          });
        },
        select: () => ({
          eq: () => ({
            maybeSingle: () => {
              calls.push(`read ${table}`);
              return respond(
                options.profileLookupFails ? { code: "57014" } : null,
                options.profileExists ? { id: "user-new" } : null,
              );
            },
          }),
        }),
      };
    },
  };

  return { admin: admin as never, calls };
}

function provision(
  admin: never,
  overrides: Partial<Parameters<typeof provisionMinistry>[0]> = {},
) {
  return provisionMinistry({
    admin,
    ein: "12-3456789",
    isNewUser: true,
    legalName: "Unit fixture ministry",
    userId: "user-new",
    ...overrides,
  });
}

let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  logged.mockRestore();
});

describe("provisionMinistry", () => {
  it("creates the organisation, profile and application", async () => {
    const { admin, calls } = fakeAdmin();

    await expect(provision(admin)).resolves.toEqual({
      ok: true,
      organizationId: "org-new",
    });
    expect(calls).toEqual([
      "read profiles",
      "insert organizations",
      "insert profiles",
      "insert applications",
    ]);
  });

  it("changes nothing for an address that already has an account", async () => {
    const { admin, calls } = fakeAdmin();

    await expect(provision(admin, { isNewUser: false })).resolves.toEqual({
      error: EMAIL_IN_USE_MESSAGE,
      ok: false,
      reason: "email_in_use",
    });
    expect(calls).toEqual([]);
  });

  it("changes nothing, and keeps the user, when the user already has a profile", async () => {
    const { admin, calls } = fakeAdmin({ profileExists: true });

    const result = await provision(admin);

    expect(result).toMatchObject({ ok: false, reason: "email_in_use" });
    expect(calls).toEqual(["read profiles"]);
  });

  it("changes nothing when it cannot tell whether the account is in use", async () => {
    const { admin, calls } = fakeAdmin({ profileLookupFails: true });

    const result = await provision(admin);

    expect(result).toMatchObject({
      error: REGISTRATION_FAILED_MESSAGE,
      reason: "failed",
    });
    expect(calls).toEqual(["read profiles"]);
  });

  it.each([
    [
      "organization",
      ["read profiles", "insert organizations", "delete user user-new"],
    ],
    [
      "profile",
      [
        "read profiles",
        "insert organizations",
        "insert profiles",
        "delete organizations org-new",
        "delete user user-new",
      ],
    ],
    [
      "application",
      [
        "read profiles",
        "insert organizations",
        "insert profiles",
        "insert applications",
        "delete organizations org-new",
        "delete user user-new",
      ],
    ],
  ] as const)(
    "removes everything it created when the %s cannot be saved",
    async (step, expected) => {
      const { admin, calls } = fakeAdmin({ fail: step });

      const result = await provision(admin);

      expect(calls).toEqual(expected);
      expect(result).toEqual({
        error: REGISTRATION_FAILED_MESSAGE,
        ok: false,
        reason: "failed",
      });
    },
  );

  it("never shows or logs the database's own wording", async () => {
    const { admin } = fakeAdmin({ fail: "organization" });

    const result = await provision(admin);

    expect(JSON.stringify(result)).not.toMatch(/duplicate|constraint|ein/i);
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(
      /duplicate|constraint|12-3456789/,
    );
    expect(logged).toHaveBeenCalledWith("Ministry registration failed", {
      code: "23505",
      step: "organization",
    });
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendInvitation } from "@/lib/invitations";

/**
 * An invitation opens an account that starts without a password, and never
 * changes what an address with a SAVE account may do. Fictional addresses.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));

type Account = { confirmed?: boolean; id: string };
type Profile = { deactivated_at: string | null; role: string };

const EMAIL = "e2e-invited@example.test";
let accounts: Record<string, Account>;
let profiles: Record<string, Profile>;
let sent: string[];
let next: number;

const refuse = (code: string) => ({ data: { user: null }, error: { code } });

/** What Supabase does with an address, for the calls an invitation makes. */
const auth = {
  deleteUser: vi.fn(async (id: string) => {
    accounts = Object.fromEntries(
      Object.entries(accounts).filter(([, account]) => account.id !== id),
    );
    return { data: {}, error: null };
  }),
  generateLink: vi.fn(async ({ email }: { email: string }) => {
    if (accounts[email]?.confirmed) return refuse("email_exists");
    accounts[email] ??= { id: `user-${(next += 1)}` };
    return { data: { user: accounts[email] }, error: null };
  }),
  inviteUserByEmail: vi.fn(async (email: string) => {
    if (accounts[email]?.confirmed) return refuse("email_exists");
    accounts[email] ??= { id: `user-${(next += 1)}` };
    sent.push(email);
    return { data: { user: accounts[email] }, error: null };
  }),
};
const admin = {
  auth: { admin: auth },
  from: () => ({
    select: () => ({
      eq: (_: string, id: string) => ({
        maybeSingle: async () => ({ data: profiles[id] ?? null, error: null }),
      }),
    }),
  }),
} as never;

const invite = () =>
  sendInvitation(admin, {
    email: EMAIL,
    mayResend: ({ deactivated_at, role }) =>
      role === "reviewer" && !deactivated_at,
    metadata: { full_name: "E2E Invited" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  accounts = {};
  profiles = {};
  sent = [];
  next = 0;
});

describe("an invitation", () => {
  it("makes a new account wherever SAVE has none", async () => {
    for (const earlier of [undefined, { id: "earlier" }]) {
      if (earlier) accounts[EMAIL] = earlier;
      sent = [];
      const { resent, userId } = await invite();

      expect(resent).toBe(false);
      expect(userId).not.toBe("earlier");
      expect(accounts[EMAIL]).toEqual({ id: userId });
      expect(sent).toEqual([EMAIL]);
    }
    expect(auth.inviteUserByEmail).toHaveBeenLastCalledWith(EMAIL, {
      data: { full_name: "E2E Invited" },
      redirectTo: expect.stringMatching(/\/auth\/confirm\?next=%2Fwelcome$/),
    });
  });

  it("is sent again to someone who has not opened the first", async () => {
    accounts[EMAIL] = { id: "colleague" };
    profiles.colleague = { deactivated_at: null, role: "reviewer" };

    expect(await invite()).toEqual({ resent: true, userId: "colleague" });
    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(sent).toEqual([EMAIL]);
  });

  it.each([
    ["a ministry's account", { deactivated_at: null, role: "ministry" }],
    [
      "a closed staff account",
      { deactivated_at: "2026-12-01T00:00:00Z", role: "reviewer" },
    ],
  ])("is not sent to %s, which stays as it is", async (_, profile) => {
    accounts[EMAIL] = { id: "existing" };
    profiles.existing = profile;

    await expect(invite()).rejects.toThrow(/already has a SAVE account/);
    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it("is not sent to an address in use", async () => {
    accounts[EMAIL] = { confirmed: true, id: "existing" };

    await expect(invite()).rejects.toThrow(/already has a SAVE account/);
    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it("that cannot be emailed says why", async () => {
    auth.inviteUserByEmail.mockResolvedValueOnce(
      refuse("email_address_not_authorized") as never,
    );

    await expect(invite()).rejects.toThrow(/\(SMTP\) has to be set up/);
  });
});

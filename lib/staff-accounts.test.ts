// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getStaffAccounts, inviteStaff } from "@/lib/staff-accounts";
import { supabase } from "@/lib/supabase.fixture";

/**
 * Staff accounts. Who may change what, and that every change is on record, is
 * enforced and tested in the database (assessment-integrity.test.sql) and end
 * to end (e2e/09-staff-accounts.spec.ts); this covers what surrounds it.
 */

const auth = vi.hoisted(() => ({ deleteUser: vi.fn(), invite: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: () => new Headers({ origin: "https://www.example.test" }),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return {
    createAdminClient: () => ({
      ...(supabase.admin as object),
      auth: {
        admin: {
          deleteUser: auth.deleteUser,
          getUserById: async (id: string) => ({
            data: { user: { email: `${id}@example.test`, factors: [], id } },
          }),
          inviteUserByEmail: auth.invite,
        },
      },
    }),
  };
});
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

const invitation = {
  email: " new@example.test ",
  name: " E2E New Colleague ",
  role: "reviewer",
};

beforeEach(() => {
  vi.clearAllMocks();
  auth.invite.mockResolvedValue({ data: { user: { id: "new-1" } } });
  supabase.reset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("inviting a colleague", () => {
  it("emails a link to the welcome page, then gives the account its role", async () => {
    const actor = supabase.signInAs("admin");

    expect(await inviteStaff(invitation)).toEqual({ resent: false });
    expect(auth.invite).toHaveBeenCalledWith("new@example.test", {
      data: { full_name: "E2E New Colleague" },
      redirectTo: expect.stringMatching(/\/auth\/confirm\?next=%2Fwelcome$/),
    });
    expect(supabase.onlyCall("staff_account_change")).toMatchObject({
      p_actor: actor,
      p_change: "staff_invited",
      p_display_name: "E2E New Colleague",
      p_role: "reviewer",
      p_user_id: "new-1",
    });
  });

  it("sends nothing for a reviewer, or for a role that is not staff", async () => {
    supabase.signInAs("reviewer");
    await expect(inviteStaff(invitation)).rejects.toThrow(/administrator/);

    supabase.signInAs("admin");
    await expect(inviteStaff({ ...invitation, role: "donor" })).rejects.toThrow(
      "Choose Reviewer or Administrator.",
    );
    expect(auth.invite).not.toHaveBeenCalled();
    expect(supabase.calls).toEqual([]);
  });

  it("sends the email again to someone who has not accepted, and changes nothing", async () => {
    supabase.signInAs("admin");
    supabase.tables.profiles = [
      { deactivated_at: null, id: "new-1", role: "reviewer" },
    ];

    expect(await inviteStaff(invitation)).toEqual({ resent: true });
    expect(supabase.calls).toEqual([]);
  });

  it("never turns someone else's account into a staff account, or removes it", async () => {
    supabase.signInAs("admin");
    auth.invite.mockResolvedValueOnce({
      data: { user: null },
      error: { code: "email_exists" },
    });
    await expect(inviteStaff(invitation)).rejects.toThrow(
      /already has a SAVE account/,
    );
    expect(supabase.calls).toEqual([]);

    // Invited as a donor, and has not opened that email yet.
    supabase.tables.profiles = [
      { deactivated_at: null, id: "new-1", role: "donor" },
    ];
    supabase.replies = [
      { error: { code: "PT409", message: "E2E: already in use." } },
    ];
    await expect(inviteStaff(invitation)).rejects.toMatchObject({
      status: 409,
    });
    expect(auth.deleteUser).not.toHaveBeenCalled();
  });

  it("says what to do when SAVE cannot send the email", async () => {
    supabase.signInAs("admin");
    auth.invite.mockResolvedValueOnce({
      data: { user: null },
      error: { code: "email_address_not_authorized" },
    });

    await expect(inviteStaff(invitation)).rejects.toThrow(/SMTP/);
  });
});

describe("a request to reset a lost authenticator", () => {
  const event = (
    action: string,
    hoursAgo: number,
    actor_id = "admin-2",
  ): Record<string, unknown> => ({
    action,
    actor_id,
    actor_name: "E2E Second Administrator",
    details: {},
    id: `${action}-${hoursAgo}`,
    occurred_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
    reason: "E2E fixture: called them.",
    subject_id: "colleague-1",
    subject_label: "E2E Colleague",
  });
  const request = async (...events: Record<string, unknown>[]) => {
    supabase.signInAs("admin");
    supabase.tables = {
      profiles: [{ id: "colleague-1", role: "reviewer" }],
      staff_audit_events: events,
    };
    // The session's own profile is read first, then the list.
    const { accounts } = await getStaffAccounts();
    return accounts.find((account) => account.id === "colleague-1")!
      .resetRequest;
  };

  it("waits for another administrator", async () => {
    expect(await request(event("staff_mfa_reset_requested", 1))).toEqual({
      by: "E2E Second Administrator",
      isMine: false,
      reason: "E2E fixture: called them.",
    });
    expect(
      await request(event("staff_mfa_reset_requested", 1, "admin-1")),
    ).toMatchObject({ isMine: true });
  });

  it("is over once it is used, or a day old", async () => {
    expect(
      await request(
        event("staff_mfa_reset", 1),
        event("staff_mfa_reset_requested", 2),
      ),
    ).toBeNull();
    expect(await request(event("staff_mfa_reset_requested", 25))).toBeNull();
  });
});

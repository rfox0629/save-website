// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getStaffAccounts, inviteStaff } from "@/lib/staff-accounts";
import { supabase } from "@/lib/supabase.fixture";

/**
 * Staff accounts. Who may change what, and that every change is on record, is
 * enforced and tested in the database (assessment-integrity.test.sql) and end
 * to end (e2e/09-staff-accounts.spec.ts), and which addresses can be invited in
 * lib/invitations.test.ts; this covers what surrounds them.
 */

const sendInvitation = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/invitations", () => ({ sendInvitation }));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return {
    createAdminClient: () => ({
      ...(supabase.admin as object),
      auth: {
        admin: {
          getUserById: async (id: string) => ({
            data: { user: { email: `${id}@example.test`, factors: [], id } },
          }),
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
  sendInvitation.mockResolvedValue({ resent: false, userId: "new-1" });
  supabase.reset();
});

describe("inviting a colleague", () => {
  it("emails them, then gives the account its role", async () => {
    const actor = supabase.signInAs("admin");

    expect(await inviteStaff(invitation)).toEqual({ resent: false });
    expect(sendInvitation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        email: "new@example.test",
        metadata: { full_name: "E2E New Colleague" },
      }),
    );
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
    expect(sendInvitation).not.toHaveBeenCalled();
    expect(supabase.calls).toEqual([]);
  });

  it("emails again only someone who is staff already, and changes nothing", async () => {
    supabase.signInAs("admin");
    sendInvitation.mockResolvedValue({ resent: true, userId: "new-1" });

    expect(await inviteStaff(invitation)).toEqual({ resent: true });
    expect(supabase.calls).toEqual([]);

    const { mayResend } = sendInvitation.mock.calls[0][1];
    const open = { deactivated_at: null };
    expect(mayResend({ ...open, role: "reviewer" })).toBe(true);
    expect(mayResend({ ...open, role: "admin" })).toBe(true);
    expect(mayResend({ ...open, role: "donor" })).toBe(false);
    expect(mayResend({ ...open, role: "ministry" })).toBe(false);
    expect(
      mayResend({ deactivated_at: "2026-12-01T00:00:00Z", role: "reviewer" }),
    ).toBe(false);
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

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { approveDonorRequest } from "@/app/actions/donor-requests";
import { supabase } from "@/lib/supabase.fixture";

/** Approving a donor's request for access. Which addresses can be invited is
 * tested in lib/invitations.test.ts. */

const sendInvitation = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/invitations", () => ({ sendInvitation }));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

const approved = {
  table: "donor_requests",
  type: "update",
  values: { status: "approved" },
};

beforeEach(() => {
  vi.clearAllMocks();
  supabase.reset();
  supabase.signInAs("admin");
  supabase.tables.donor_requests = [
    {
      email: "e2e-donor@example.test",
      full_name: "E2E Donor",
      id: "request-1",
      status: "pending",
    },
  ];
});

describe("approving a donor", () => {
  it("invites them and gives the new account the donor role", async () => {
    sendInvitation.mockResolvedValue({ resent: false, userId: "donor-9" });

    expect(await approveDonorRequest("request-1")).toEqual({ success: true });
    expect(supabase.writes).toEqual([
      {
        table: "profiles",
        type: "insert",
        values: { id: "donor-9", organization_id: null, role: "donor" },
      },
      approved,
    ]);
  });

  it("emails a donor again without touching their account", async () => {
    sendInvitation.mockResolvedValue({ resent: true, userId: "donor-9" });

    expect(await approveDonorRequest("request-1")).toEqual({ success: true });
    expect(supabase.writes).toEqual([approved]);

    const { mayResend } = sendInvitation.mock.calls[0][1];
    expect(mayResend({ deactivated_at: null, role: "donor" })).toBe(true);
    expect(mayResend({ deactivated_at: null, role: "ministry" })).toBe(false);
  });

  it("changes nothing when they cannot be invited", async () => {
    sendInvitation.mockRejectedValue(new Error("E2E: already in use."));

    expect(await approveDonorRequest("request-1")).toEqual({
      error: "E2E: already in use.",
    });
    expect(supabase.writes).toEqual([]);
  });
});

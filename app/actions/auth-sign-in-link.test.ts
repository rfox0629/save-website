// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendMagicLink } from "@/app/actions/auth";

/** A sign-in link goes to existing accounts only, and never says so. */

const signInWithOtp = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { signInWithOtp } }),
}));

beforeEach(() => {
  signInWithOtp.mockReset();
});

describe("sendMagicLink", () => {
  it("creates no account", async () => {
    signInWithOtp.mockResolvedValue({ error: null });
    await sendMagicLink({ email: "e2e@example.test" });

    expect(signInWithOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ shouldCreateUser: false }),
      }),
    );
  });

  it("gives an address nobody uses the same answer", async () => {
    signInWithOtp.mockResolvedValueOnce({ error: null });
    const known = await sendMagicLink({ email: "known@example.test" });
    signInWithOtp.mockResolvedValueOnce({
      error: { code: "otp_disabled", message: "Signups not allowed for otp" },
    });
    const unknown = await sendMagicLink({ email: "unknown@example.test" });

    expect(unknown).toEqual(known);
  });

  it("still says when too many emails were asked for", async () => {
    signInWithOtp.mockResolvedValue({
      error: {
        code: "over_email_send_rate_limit",
        message: "email rate limit exceeded",
      },
    });

    expect(await sendMagicLink({ email: "e2e@example.test" })).toEqual({
      error: expect.stringMatching(/Too many email requests/),
    });
  });
});

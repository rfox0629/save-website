// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /auth/confirm finishes a magic-link or password-reset sign-in. It must send
 * the person on to a same-site path on the host they came in on, so the
 * session cookie it has just set applies there.
 */

const mocks = vi.hoisted(() => ({
  exchangeError: null as null | { message: string },
  role: "donor" as string | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: {
      exchangeCodeForSession: async () => ({ error: mocks.exchangeError }),
      getUser: async () => ({ data: { user: { id: "user-1" } } }),
    },
    from: () => {
      const builder = {
        eq: () => builder,
        maybeSingle: async () => ({ data: mocks.role ? { role: mocks.role } : null }),
        select: () => builder,
      };
      return builder;
    },
  }),
}));

async function confirm(query: string) {
  const { GET } = await import("@/app/auth/confirm/route");
  return GET(new NextRequest(`http://localhost:3100/auth/confirm?${query}`));
}

beforeEach(() => {
  mocks.exchangeError = null;
  mocks.role = "donor";
});

describe("/auth/confirm", () => {
  it("sends a reset link on to the reset page, as a relative address", async () => {
    const response = await confirm("code=abc&next=%2Freset-password");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/reset-password");
  });

  it("without a destination, sends the person to their own home", async () => {
    const response = await confirm("code=abc");
    expect(response.headers.get("location")).toBe("/donors");
  });

  it("never sends anyone off the site", async () => {
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example"]) {
      const response = await confirm(`code=abc&next=${encodeURIComponent(next)}`);
      expect(response.headers.get("location"), next).toBe("/donors");
    }
  });

  it("sends an expired or reused link to sign-in, keeping a safe destination", async () => {
    mocks.exchangeError = { message: "invalid flow state" };
    const response = await confirm("code=abc&next=%2Freset-password");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "/login?message=invalid-link&redirectTo=%2Freset-password",
    );
  });
});

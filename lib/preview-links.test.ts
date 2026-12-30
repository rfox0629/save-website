// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createPreviewLink,
  revokePreviewLink,
} from "@/app/actions/preview-links";
import {
  generatePreviewToken,
  hashPreviewToken,
  resolvePreviewToken,
} from "@/lib/preview-links";
import {
  isPreviewScope,
  isWellFormedPreviewToken,
  previewLifetimeHours,
  previewLinkState,
} from "@/lib/preview-links-shared";

/**
 * Platform Preview links let an administrator open one ministry's experience
 * without a sign-in. Only a well-formed, known, unrevoked, unexpired token in
 * the right scope opens anything; only an administrator makes or revokes one.
 */

const mocks = vi.hoisted(() => {
  const state = {
    context: null as null | {
      profile: { display_name: string | null; role: string };
      user: { email: string; id: string };
    },
    calls: [] as { name: string; params: Record<string, unknown> }[],
    contextError: null as Error | null,
    linkRow: null as null | Record<string, unknown>,
    queriedHashes: [] as string[],
  };

  const client = {
    from(table: string) {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      let filterValue: unknown = null;
      Object.assign(builder, {
        eq: (column: string, value: unknown) => {
          if (table === "preview_links" && column === "token_hash") {
            state.queriedHashes.push(String(value));
          }
          filterValue = value;
          return builder;
        },
        is: chain,
        limit: chain,
        maybeSingle: async () => {
          if (table === "preview_links") {
            return { data: state.linkRow, error: null };
          }
          if (table === "organizations") {
            return {
              data: filterValue
                ? { id: filterValue, legal_name: "Fixture Ministry" }
                : null,
              error: null,
            };
          }
          return { data: null, error: null };
        },
        order: chain,
        select: chain,
        then: (
          resolve: (value: unknown) => unknown,
          reject: (reason: unknown) => unknown,
        ) => Promise.resolve({ data: null, error: null }).then(resolve, reject),
      });
      return builder;
    },
    rpc: async (name: string, params: Record<string, unknown>) => {
      state.calls.push({ name, params });
      return { data: "link-1", error: null };
    },
  };

  return { client, state };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({
  headers: () =>
    new Headers({ host: "www.example.org", "x-forwarded-proto": "https" }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => mocks.client,
}));
vi.mock("@/lib/review", () => ({
  requireReviewerMutationAccess: async () => {
    if (mocks.state.contextError) {
      throw mocks.state.contextError;
    }
    return mocks.state.context;
  },
}));

const admin = {
  profile: { display_name: "Fixture Admin", role: "admin" },
  user: { email: "admin@example.org", id: "admin-1" },
};
const reviewer = {
  profile: { display_name: "Fixture Reviewer", role: "reviewer" },
  user: { email: "reviewer@example.org", id: "reviewer-1" },
};
const future = () => new Date(Date.now() + 3_600_000).toISOString();

beforeEach(() => {
  Object.assign(mocks.state, {
    context: admin,
    calls: [],
    contextError: null,
    linkRow: null,
    queriedHashes: [],
  });
});

describe("tokens", () => {
  it("are 256 random bits, well formed, and never stored as themselves", () => {
    const tokens = new Set(
      Array.from({ length: 200 }, () => generatePreviewToken()),
    );
    expect(tokens.size).toBe(200);
    for (const token of Array.from(tokens)) {
      expect(isWellFormedPreviewToken(token)).toBe(true);
      expect(hashPreviewToken(token)).toMatch(/^[0-9a-f]{64}$/);
      expect(hashPreviewToken(token)).not.toContain(token);
    }
  });

  it.each([
    undefined,
    null,
    42,
    "",
    "short",
    "a".repeat(44),
    `${"a".repeat(42)}!`,
  ])("rejects the malformed token %s without a lookup", async (token) => {
    expect(isWellFormedPreviewToken(token)).toBe(false);
    expect(await resolvePreviewToken(token)).toBeNull();
    expect(mocks.state.queriedHashes).toEqual([]);
  });
});

describe("link state", () => {
  it("is revoked, expired or active, in that order of precedence", () => {
    const now = new Date("2026-12-06T12:00:00Z");
    expect(
      previewLinkState(
        {
          expires_at: "2026-12-07T00:00:00Z",
          revoked_at: "2026-12-06T11:00:00Z",
        },
        now,
      ),
    ).toBe("revoked");
    expect(
      previewLinkState(
        { expires_at: "2026-12-06T12:00:00Z", revoked_at: null },
        now,
      ),
    ).toBe("expired");
    expect(
      previewLinkState({ expires_at: "not a date", revoked_at: null }, now),
    ).toBe("expired");
    expect(
      previewLinkState(
        { expires_at: "2026-12-06T12:00:01Z", revoked_at: null },
        now,
      ),
    ).toBe("active");
  });

  it("accepts only the offered scopes and lifetimes", () => {
    expect(isPreviewScope("donor")).toBe(true);
    expect(isPreviewScope("admin")).toBe(false);
    expect(previewLifetimeHours("168")).toBe(168);
    expect(previewLifetimeHours(1000)).toBeNull();
    expect(previewLifetimeHours(-1)).toBeNull();
  });
});

describe("opening a link", () => {
  const token = "A".repeat(43);

  it("looks the link up by the token's hash", async () => {
    await resolvePreviewToken(token);
    expect(mocks.state.queriedHashes).toEqual([hashPreviewToken(token)]);
  });

  it.each([
    ["unknown", null],
    ["revoked", { revoked_at: new Date().toISOString() }],
    ["expired", { expires_at: new Date(Date.now() - 1000).toISOString() }],
  ])("opens nothing for an %s link", async (_name, override) => {
    mocks.state.linkRow =
      override === null
        ? null
        : {
            expires_at: future(),
            id: "link-1",
            organization_id: "org-1",
            revoked_at: null,
            scope: "donor",
            ...override,
          };
    expect(await resolvePreviewToken(token)).toBeNull();
  });

  it("opens nothing in a scope the link was not made for", async () => {
    mocks.state.linkRow = {
      expires_at: future(),
      id: "link-1",
      organization_id: "org-1",
      revoked_at: null,
      scope: "donor",
    };
    expect(await resolvePreviewToken(token, "staff")).toBeNull();
  });
});

describe("making and revoking links", () => {
  const request = {
    lifetimeHours: 168,
    organizationId: "org-1",
    scope: "ministry",
  };

  it("lets an administrator make a link, storing only its hash", async () => {
    const result = await createPreviewLink(request);
    expect("url" in result && result.url).toMatch(
      /^https:\/\/www\.example\.org\/preview-link\/[A-Za-z0-9_-]{43}$/,
    );
    const token = ("url" in result ? result.url : "").split("/").pop()!;
    expect(mocks.state.calls).toEqual([
      {
        name: "preview_link_create",
        params: {
          p_actor: expect.objectContaining({ id: "admin-1" }),
          p_link: expect.objectContaining({
            organization_id: "org-1",
            scope: "ministry",
            token_hash: hashPreviewToken(token),
          }),
        },
      },
    ]);
    expect(JSON.stringify(mocks.state.calls)).not.toContain(token);
  });

  it("lets an administrator revoke one, in their own name", async () => {
    expect(await revokePreviewLink("link-1")).toEqual({});
    expect(mocks.state.calls).toEqual([
      {
        name: "preview_link_revoke",
        params: {
          p_actor: expect.objectContaining({ id: "admin-1" }),
          p_link_id: "link-1",
        },
      },
    ]);
  });

  it("refuses a reviewer", async () => {
    mocks.state.context = reviewer;
    expect(await createPreviewLink(request)).toEqual({
      error: "Only a SAVE administrator can manage preview links.",
    });
    expect(await revokePreviewLink("link-1")).toEqual({
      error: "Only a SAVE administrator can manage preview links.",
    });
    expect(mocks.state.calls).toEqual([]);
  });

  it("refuses a caller with no session", async () => {
    mocks.state.contextError = new Error("Unauthorized");
    expect(await createPreviewLink(request)).toEqual({ error: "Unauthorized" });
    expect(mocks.state.calls).toEqual([]);
  });

  it.each([
    { ...request, scope: "admin" },
    { ...request, lifetimeHours: 24 * 365 },
  ])("refuses a scope or lifetime it does not offer: %o", async (input) => {
    expect("error" in (await createPreviewLink(input))).toBe(true);
    expect(mocks.state.calls).toEqual([]);
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadPublicPreview,
  publicPreviewSwitchedOn,
} from "@/lib/public-preview";
import { parseDemonstration } from "@/lib/preview-demonstration";
import { publicPreviewSubject } from "@/lib/preview-view-model";

/**
 * The public preview is open to anyone, so it must read only its own
 * sanitized row, through row-level security, and stop the moment either
 * switch is off. It never reads a real record.
 */

const mocks = vi.hoisted(() => ({
  clients: [] as { key: string; options: unknown }[],
  row: null as null | { content: unknown },
  tables: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, key: string, options: unknown) => {
    mocks.clients.push({ key, options });
    const builder = {
      eq: () => builder,
      maybeSingle: async () => ({ data: mocks.row, error: null }),
      select: () => builder,
    };
    return {
      from: (table: string) => {
        mocks.tables.push(table);
        return builder;
      },
    };
  },
}));

const content = {
  notice: "E2E fixture: demonstration only.",
  organization: { legal_name: "Fixture Ministry", primary_focus: ["Discipleship"] },
  real_status: "Not assessed",
};

beforeEach(() => {
  mocks.clients = [];
  mocks.row = { content };
  mocks.tables = [];
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-anon-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
  vi.stubEnv("PUBLIC_PREVIEW_ENABLED", "");
});

describe("the switch", () => {
  it("is on unless set to false", () => {
    expect(publicPreviewSwitchedOn(undefined)).toBe(true);
    expect(publicPreviewSwitchedOn("")).toBe(true);
    expect(publicPreviewSwitchedOn("true")).toBe(true);
    expect(publicPreviewSwitchedOn("false")).toBe(false);
    expect(publicPreviewSwitchedOn(" FALSE ")).toBe(false);
  });

  it("switched off in the app, reads nothing at all", async () => {
    vi.stubEnv("PUBLIC_PREVIEW_ENABLED", "false");
    expect(await loadPublicPreview()).toBeNull();
    expect(mocks.clients).toEqual([]);
  });

  it("switched off in the database (no row visible), shows nothing", async () => {
    mocks.row = null;
    expect(await loadPublicPreview()).toBeNull();
  });
});

describe("reading the preview", () => {
  it("uses the public key with no session, and reads only its own table", async () => {
    const preview = await loadPublicPreview();
    expect(preview?.subject.organization.legal_name).toBe("Fixture Ministry");
    expect(mocks.clients).toHaveLength(1);
    expect(mocks.clients[0].key).toBe("public-anon-key");
    expect(mocks.clients[0].options).toMatchObject({
      auth: { persistSession: false },
    });
    expect(mocks.tables).toEqual(["public_preview"]);
  });

  it("shows nothing for content without an organization", async () => {
    mocks.row = { content: { notice: "No organization" } };
    expect(await loadPublicPreview()).toBeNull();
  });

  it("shows nothing for malformed content", async () => {
    mocks.row = { content: { organization: { legal_name: "" } } };
    expect(await loadPublicPreview()).toBeNull();
  });
});

describe("the demonstration subject", () => {
  it("matches no real record and is never library-visible", () => {
    const demo = parseDemonstration(content)!;
    const subject = publicPreviewSubject(demo)!;
    expect(subject.organization.id).toBe("00000000-0000-4000-8000-00000000d3e1");
    expect(subject.organization.library_visible).toBe(false);
    expect(subject.organization.notes).toBeNull();
    expect(subject.application?.id).toBe("00000000-0000-4000-8000-00000000d3e0");
  });
});

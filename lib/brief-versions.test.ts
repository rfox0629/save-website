// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/diligence", () => ({
  getRelationalDiligenceStatus: vi.fn(),
}));

import { hashBriefDocument } from "@/lib/brief-document-hash";
import {
  ensureBriefVersion,
  getApprovedBriefDocument,
} from "@/lib/brief-versions";
import { buildDonorBriefDocument } from "@/lib/donor-brief-view";

/**
 * Brief versions (F-7): donors read only the approved snapshot, and a
 * snapshot that does not check out is never shown. All data is a fictional
 * E2E fixture.
 */

const document = buildDonorBriefDocument(
  {
    checks: [],
    diligence: null,
    organization: {
      focus: [],
      founded: null,
      location: "Springfield, IL",
      name: "E2E Fixture Ministry",
    },
    relationalDiligence: null,
    voiceAlignmentStatus: null,
  },
  {
    cautions: [],
    commendations: ["E2E commendation (fixture)."],
    generated_at: "2026-12-03T00:00:00Z",
    headline: null,
    include_voice_alignment: false,
    ministry_description: "E2E fixture summary.",
    recommendation_level: "Recommended",
    voice_alignment_statement: null,
  },
);
const hash = hashBriefDocument(document);

function version(overrides: Record<string, unknown> = {}) {
  return {
    application_id: "app-1",
    brief_id: "brief-1",
    content: JSON.parse(JSON.stringify(document)),
    content_hash: hash,
    id: "version-1",
    version: 1,
    ...overrides,
  };
}

/** A stand-in client over `brief_versions`. */
function fakeAdmin(row: Record<string, unknown> | null) {
  const inserted: Array<Record<string, unknown>> = [];
  const chain = {
    eq: () => chain,
    limit: () => chain,
    maybeSingle: async () => ({ data: row, error: null }),
    order: () => chain,
  };

  return {
    admin: {
      from: () => ({
        insert: (payload: Record<string, unknown>) => {
          inserted.push(payload);
          return {
            select: () => ({
              single: async () => ({
                data: { ...payload, id: "version-new" },
                error: null,
              }),
            }),
          };
        },
        select: () => chain,
      }),
    } as never,
    inserted,
  };
}

const published = {
  approved_by: "reviewer-2",
  approved_version_id: "version-1",
  id: "brief-1",
  published: true,
};

describe("getApprovedBriefDocument", () => {
  it("returns the approved snapshot", async () => {
    const result = await getApprovedBriefDocument(
      fakeAdmin(version()).admin,
      published,
    );

    expect(result?.document).toEqual(document);
  });

  it("fails closed", async () => {
    const cases: Array<[string, Record<string, unknown> | null, object]> = [
      ["not published", version(), { published: false }],
      ["not approved", version(), { approved_by: null }],
      ["no approved version", version(), { approved_version_id: null }],
      ["version missing", null, {}],
      ["another Brief's version", version({ brief_id: "brief-2" }), {}],
      ["hash mismatch", version({ content_hash: "0".repeat(64) }), {}],
      [
        "edited snapshot",
        version({
          content: { ...JSON.parse(JSON.stringify(document)), cautions: ["x"] },
        }),
        {},
      ],
      ["not a document", version({ content: { schemaVersion: 1 } }), {}],
    ];

    for (const [name, row, overrides] of cases) {
      expect(
        await getApprovedBriefDocument(fakeAdmin(row).admin, {
          ...published,
          ...overrides,
        }),
        name,
      ).toBeNull();
    }
  });
});

describe("ensureBriefVersion", () => {
  const params = {
    actor: null,
    brief: { application_id: "app-1", id: "brief-1" },
    document,
    hash,
    reason: "E2E",
  };

  it("reuses the latest version when the document is unchanged", async () => {
    const { admin, inserted } = fakeAdmin(version());
    const result = await ensureBriefVersion({ ...params, admin });

    expect(result.id).toBe("version-1");
    expect(inserted).toHaveLength(0);
  });

  it("adds the next version when the document changed", async () => {
    const { admin, inserted } = fakeAdmin(
      version({ content_hash: "f".repeat(64), version: 3 }),
    );
    const result = await ensureBriefVersion({ ...params, admin });

    expect(result.id).toBe("version-new");
    expect(inserted).toEqual([
      expect.objectContaining({ content_hash: hash, version: 4 }),
    ]);
  });

  it("starts at version 1", async () => {
    const { admin, inserted } = fakeAdmin(null);
    await ensureBriefVersion({ ...params, admin });

    expect(inserted[0].version).toBe(1);
  });
});

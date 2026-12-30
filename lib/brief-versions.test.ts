// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { hashBriefDocument } from "@/lib/brief-document-hash";
import { getApprovedBriefDocument } from "@/lib/brief-versions";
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
  },
  {
    cautions: [],
    commendations: ["E2E commendation (fixture)."],
    generated_at: "2026-12-03T00:00:00Z",
    headline: null,
    include_voice_alignment: false,
    ministry_description: "E2E fixture summary.",
    rationale: null,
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
  const query = {
    eq: () => query,
    maybeSingle: async () => ({ data: row, error: null }),
  };

  return { from: () => ({ select: () => query }) } as never;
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
      fakeAdmin(version()),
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
        await getApprovedBriefDocument(fakeAdmin(row), {
          ...published,
          ...overrides,
        }),
        name,
      ).toBeNull();
    }
  });
});

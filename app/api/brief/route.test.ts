// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/brief/route";
import { buildLiveBrief } from "@/lib/assessment-change";
import type { BriefWording } from "@/lib/brief-document-inputs";
import { APP, briefInputs, supabase } from "@/lib/supabase.fixture";

/**
 * Saving, publishing and unpublishing a SAVE Brief (USA-380, USA-381). Each is
 * one database function: the route never writes the Brief itself, so a failed
 * history write or an approval given meanwhile cannot leave an outdated Brief
 * in front of donors.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: () => new Headers({ origin: "https://example.test" }),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});
vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

const DECLARATION = {
  has_disqualifying_conflict: false,
  relationships: "None",
};

function savedWording(): BriefWording {
  const { generated_at, ...wording } = briefInputs().brief!;
  void generated_at;

  return wording;
}

async function post(body: Record<string, unknown>) {
  const response = await POST(
    new Request("http://localhost/api/brief", {
      body: JSON.stringify({ application_id: APP, ...body }),
      method: "POST",
    }),
  );

  return { body: await response.json(), status: response.status };
}

const save = (
  change: Partial<BriefWording> = {},
  expected: BriefWording | null = savedWording(),
) =>
  post({
    action: "save",
    declaration: DECLARATION,
    expected,
    wording: { ...savedWording(), ...change },
  });

let author: unknown;

beforeEach(() => {
  supabase.reset();
  author = supabase.signInAs("reviewer");
  supabase.tables.donor_briefs = [
    {
      ...savedWording(),
      application_id: APP,
      generated_actor_name: "E2E Colleague",
      generated_at: "2026-12-01T00:00:00.000Z",
      published: false,
      slug: "e2e-fixture",
    },
  ];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("saving", () => {
  it("shows none of the Brief to someone who declared a conflict", async () => {
    supabase.tables.assessment_declarations = [
      {
        application_id: APP,
        declarant_id: (author as { id: string }).id,
        has_disqualifying_conflict: true,
      },
    ];
    const { body, status } = await save({}, {
      ...savedWording(),
      headline: "E2E: stale",
    });

    expect(status).toBe(403);
    expect(Object.keys(body)).toEqual(["error"]);
    expect(supabase.calls).toEqual([]);
  });

  it("sends an edit with the wording it started from and the Brief it makes", async () => {
    supabase.replies = [{ data: { revoked: true, was_published: true } }];
    const { body, status } = await save({ headline: "E2E: a new headline" });

    expect(status).toBe(200);
    const call = supabase.onlyCall("brief_save");
    expect(call).toMatchObject({
      p_actor: author,
      p_declaration: { relationships: "None" },
      p_expected: savedWording(),
      p_reason: "donor-facing content changed (headline)",
      p_wording: { headline: "E2E: a new headline" },
    });
    expect(call.p_plan!.document.headline).toBe("E2E: a new headline");
    expect(call.p_plan!.hash).not.toBe(buildLiveBrief(briefInputs())!.hash);
    expect(supabase.writes).toEqual([]);
    expect(body).toMatchObject({
      public_url: null,
      published: false,
      revocation: { changed: ["headline"], wasPublished: true },
    });
    expect(body.revocation.message).toMatch(/^Approval withdrawn on /);
  });

  it("leaves the author's words and date alone when nothing changed", async () => {
    const { body } = await save();

    const call = supabase.onlyCall("brief_save");
    expect(call.p_wording).toEqual(savedWording());
    expect(call.p_plan).toMatchObject(buildLiveBrief(briefInputs())!);
    expect(body.revocation).toBeNull();
  });

  it("saves a first draft without a starting point", async () => {
    supabase.inputs = briefInputs({ brief: null });
    const { status } = await save({}, null);

    expect(status).toBe(200);
    expect(supabase.onlyCall("brief_save")).toMatchObject({
      p_expected: null,
      p_reason: "First draft",
      p_slug: `e2e-fixture-ministry-e2e-fixture-headline-${APP}`,
    });
  });

  it("overwrites nothing a colleague saved meanwhile, and shows it", async () => {
    supabase.replies = Array.from({ length: 3 }, () => ({
      error: { code: "PT409", message: "E2E: a colleague saved this Brief." },
    }));
    supabase.tables.donor_briefs[0].headline = "E2E: the colleague's";
    const { body, status } = await save({ headline: "E2E: mine" });

    expect(status).toBe(409);
    expect(body).toMatchObject({
      current: { ...savedWording(), headline: "E2E: the colleague's" },
      error: "E2E: a colleague saved this Brief.",
      updatedBy: "E2E Colleague",
    });
  });

  it("says that nothing was changed when the transaction fails", async () => {
    supabase.replies = [{ error: { code: "XX000", message: "E2E: down" } }];
    const { body, status } = await save({ headline: "E2E: changed" });

    expect(status).toBe(500);
    expect(body.error).toMatch(/nothing was changed/);
    expect(supabase.writes).toEqual([]);
  });

  it("refuses a level that is not one of the four, and an empty Voice Alignment section", async () => {
    const level = await save({ recommendation_level: "Highly Recommended" });
    expect(level.status).toBe(400);

    const statement = await save({ include_voice_alignment: true });
    expect(statement.status).toBe(400);
    expect(statement.body.error).toMatch(/Write the Voice Alignment statement/);
    expect(supabase.calls).toEqual([]);
  });

  it("tells an editor opened before this version to reload", async () => {
    const { body, status } = await post({
      headline: "E2E",
      published: true,
      recommendation_level: "Recommended",
    });

    expect(status).toBe(400);
    expect(body.error).toMatch(/Copy any unsaved text, then reload/);
    expect(supabase.calls).toEqual([]);
  });
});

describe("publishing", () => {
  it("publishes the Brief as it stands, with the lead's declaration", async () => {
    supabase.replies = [{ data: { slug: "e2e-fixture" } }];
    const { body } = await post({
      action: "publish",
      declaration: DECLARATION,
    });

    expect(body).toMatchObject({
      public_url: "https://example.test/brief/e2e-fixture",
      published: true,
    });
    const call = supabase.onlyCall("brief_set_published");
    expect(call).toMatchObject({
      p_declaration: { relationships: "None" },
      p_published: true,
    });
    expect(call.p_plan).toMatchObject(buildLiveBrief(briefInputs())!);
    expect(supabase.writes).toEqual([]);
  });

  it("needs the declaration, and the database's agreement", async () => {
    expect((await post({ action: "publish" })).status).toBe(400);
    expect(supabase.calls).toEqual([]);

    supabase.replies = [
      { error: { code: "PT400", message: "E2E: no decision yet." } },
    ];
    expect(await post({ action: "publish", declaration: DECLARATION })).toEqual(
      { body: { error: "E2E: no decision yet." }, status: 400 },
    );
  });

  it("takes a Brief down whatever state it is in", async () => {
    supabase.inputs = null;
    supabase.replies = [{ data: { slug: "e2e-fixture" } }];
    const { body, status } = await post({
      action: "unpublish",
      reason: "E2E fixture",
    });

    expect(status).toBe(200);
    expect(body.published).toBe(false);
    expect(supabase.onlyCall("brief_set_published")).toMatchObject({
      p_published: false,
      p_reason: "E2E fixture",
    });
  });
});

// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

import { GET } from "@/app/api/status/[applicationId]/route";
import { APP, supabase } from "@/lib/supabase.fixture";

/** What a ministry's page is told while SAVE evaluates its application. */

vi.mock("@/lib/supabase/server", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createClient: () => supabase.session };
});

const ask = async (applicationId = APP) => {
  const response = await GET(new Request("http://127.0.0.1/api/status"), {
    params: { applicationId },
  });

  return { body: await response.json(), status: response.status };
};

beforeEach(() => {
  supabase.reset();
  supabase.tables.applications = [{ id: APP, status: "under_review" }];
});

it("gives a ministry the stage of its application", async () => {
  supabase.signInAs("ministry");

  expect(await ask()).toEqual({
    body: { applicationId: APP, status: "under_review" },
    status: 200,
  });
  expect((await ask("app-2")).status).toBe(404);
});

it("does not say what the evaluation found", async () => {
  supabase.signInAs("ministry");
  supabase.tables.applications = [{ id: APP, status: "hard_stop" }];

  expect((await ask()).body.status).toBe("under_review");
});

it("answers nobody else", async () => {
  expect((await ask()).status).toBe(401);

  for (const role of ["admin", "donor", "reviewer", null] as const) {
    supabase.signInAs(role);
    expect((await ask()).status, String(role)).toBe(403);
  }
});

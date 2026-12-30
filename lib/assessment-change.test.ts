// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AssessmentChangeError,
  changeAssessment,
  readBriefInputs,
} from "@/lib/assessment-change";
import { hashBriefDocument } from "@/lib/brief-document-hash";
import { withRecord } from "@/lib/brief-document-inputs";
import { APP, briefInputs, supabase } from "@/lib/supabase.fixture";

/**
 * How every staff change is saved (USA-381): one database function, sent the
 * Brief the change will give. What the function itself does, and that nothing
 * is written when any part fails, is tested in the database:
 * supabase/tests/assessment-integrity.test.sql.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const refusal = (code: string, message = "E2E: refused") => ({
  error: { code, message },
});

function resolveOneFlag() {
  return changeAssessment(supabase.admin, APP, (inputs) => ({
    call: (plan) => supabase.rpc("e2e_change", { p_plan: plan }),
    inputs: withRecord(inputs, { open_flags: inputs.record.open_flags - 1 }),
  }));
}

beforeEach(() => {
  supabase.reset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("changeAssessment", () => {
  it("sends the Brief donors would read once the change is made", async () => {
    await resolveOneFlag();

    const plan = supabase.onlyCall("e2e_change").p_plan!;
    expect(plan.inputs.record.open_flags).toBe(0);
    expect(plan.document.diligence).toContainEqual({
      done: true,
      label: "Risk flags reviewed",
    });
    expect(plan.hash).toBe(hashBriefDocument(plan.document as never));
  });

  it("sends no Brief when none has been written", async () => {
    supabase.inputs = briefInputs({ brief: null });
    await resolveOneFlag();

    expect(supabase.onlyCall("e2e_change").p_plan).toBeNull();
  });

  it("plans again from the new record when a colleague was first", async () => {
    const first = supabase.inputs!;
    supabase.replies = [refusal("PT409")];
    supabase.afterCall = () => {
      supabase.inputs = withRecord(first, { open_flags: 5 });
    };
    await resolveOneFlag();

    expect(
      supabase.calls.map(
        ({ params }) =>
          (params.p_plan as { inputs: typeof first }).inputs.record.open_flags,
      ),
    ).toEqual([0, 4]);
  });

  it("stops after three attempts, and says why", async () => {
    supabase.replies = Array.from({ length: 9 }, () =>
      refusal("PT409", "E2E: the record keeps changing."),
    );

    await expect(resolveOneFlag()).rejects.toMatchObject({
      message: "E2E: the record keeps changing.",
      status: 409,
    });
    expect(supabase.calls).toHaveLength(3);
  });

  it.each([
    ["PT400", 400],
    ["PT403", 403],
    ["PT404", 404],
  ])("passes a %s refusal on without repeating it", async (code, status) => {
    supabase.replies = [refusal(code, "E2E: not like this.")];

    await expect(resolveOneFlag()).rejects.toMatchObject({
      message: "E2E: not like this.",
      status,
    });
    expect(supabase.calls).toHaveLength(1);
  });

  it("says that nothing was changed when the database fails, and not how", async () => {
    supabase.replies = [refusal("23514", 'violates check "e2e_internal"')];

    const error = await resolveOneFlag().catch((reason) => reason);
    expect(error).toBeInstanceOf(AssessmentChangeError);
    expect(error.status).toBe(500);
    expect(error.message).toBe(
      "This could not be saved, and nothing was changed. Try again.",
    );
  });

  it("answers an id that cannot be one like a record that is not there", async () => {
    supabase.replies = [refusal("22P02", "invalid input syntax for uuid")];

    await expect(resolveOneFlag()).rejects.toMatchObject({
      message: "This record could not be found.",
      status: 404,
    });
  });

  it("reports an approval that the change withdrew", async () => {
    supabase.replies = [{ data: { revoked: true, was_published: true } }];

    expect(await resolveOneFlag()).toMatchObject({
      revoked: true,
      wasPublished: true,
    });
  });
});

it("reads nothing for an application that does not exist", async () => {
  supabase.inputs = null;

  await expect(readBriefInputs(supabase.admin, APP)).rejects.toMatchObject({
    status: 404,
  });
});

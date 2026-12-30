// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ForbiddenError } from "@/lib/access-error";
import { AiTimeoutError } from "@/lib/ai/openai";
import { AssessmentChangeError } from "@/lib/assessment-change";
import { DeclaredConflictError } from "@/lib/declaration-shared";
import { describeSaveError } from "@/lib/save-error";
import { staffErrorResponse } from "@/lib/staff-route";

/**
 * What a person is told when something is refused or fails: SAVE's own words
 * where SAVE wrote some, and otherwise a plain sentence. Table names, keys and
 * library messages go to the server log.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
const FALLBACK = "E2E: it could not be saved.";

afterEach(() => log.mockClear());

describe("a staff route's answer to an error", () => {
  it.each([
    [new Error("A roadmap item needs a title."), 400],
    [new AiTimeoutError(), 400],
    [new AssessmentChangeError("E2E: it changed.", 409), 409],
    [new DeclaredConflictError(), 403],
    [new ForbiddenError("E2E: administrators only."), 403],
    [new Error("Unauthorized"), 401],
  ])("keeps the words SAVE wrote: %s", async (error, status) => {
    const response = staffErrorResponse(error, FALLBACK);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: error.message });
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    new TypeError("Cannot read properties of undefined (reading 'secret')"),
    z.object({ email: z.string() }).safeParse({}).error,
    Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), {
      code: "ECONNREFUSED",
    }),
    "not an error at all",
  ])("keeps any other to the log: %s", async (error) => {
    const response = staffErrorResponse(error, FALLBACK);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: FALLBACK });
    expect(log).toHaveBeenCalledWith(FALLBACK, error);
  });
});

describe("a save the database refused", () => {
  it("shows the refusals SAVE wrote, and nothing about tables", () => {
    expect(
      describeSaveError({ code: "PT400", message: "E2E: explain it." }),
    ).toBe("E2E: explain it.");
    expect(log).not.toHaveBeenCalled();

    const raw = {
      code: "23505",
      message: "duplicate key value violates unique constraint",
    };
    expect(describeSaveError(raw, FALLBACK)).toBe(FALLBACK);
    expect(describeSaveError(null)).toBe(
      "This could not be saved. Please try again.",
    );
    expect(log).toHaveBeenCalledWith(FALLBACK, raw);
  });
});

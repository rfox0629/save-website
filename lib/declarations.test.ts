// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import {
  assertNoDeclaredConflict,
  DECLARATION_CONFLICT,
  DECLARATION_INTRO,
  DECLARATION_NO_CONFLICT,
  DECLARATION_RELATIONSHIPS_LABEL,
  DECLARED_CONFLICT_MESSAGE,
  DeclarationError,
  DeclaredConflictError,
  declarationErrorStatus,
  isClearOfConflict,
  parseDeclaration,
  takeDeclaration,
  toDeclarationPayload,
} from "@/lib/declarations";
import { APP, supabase } from "@/lib/supabase.fixture";

/**
 * Conflict-of-interest declarations (founder decision, December 2026). All
 * people and records here are fictional E2E fixtures.
 */

const user = { email: "lead@example.test", id: "user-1" } as never;
const profile = { display_name: "E2E Lead", role: "admin" } as never;
const CLEAR = { has_disqualifying_conflict: false, relationships: " None " };
const CONFLICT = {
  has_disqualifying_conflict: true,
  relationships: "E2E: I serve on its board (fixture).",
};

/** Earlier declarations: whose, on which application, and their answer. */
function onRecord(...rows: Array<[string, string, boolean]>) {
  supabase.tables.assessment_declarations = rows.map(
    ([declarant_id, application_id, has_disqualifying_conflict]) => ({
      application_id,
      declarant_id,
      has_disqualifying_conflict,
    }),
  );
}

beforeEach(() => {
  supabase.reset();
  supabase.tables.applications = [{ id: APP, status: "inquiry_submitted" }];
});

describe("the declaration's wording", () => {
  it("is exactly the approved text", () => {
    expect(DECLARATION_INTRO).toBe(
      "Before you act on this assessment, declare any relationship with this ministry: as a founder, staff member, board member, volunteer, donor, family member, or through any financial tie.",
    );
    expect(DECLARATION_RELATIONSHIPS_LABEL).toBe(
      "Relationships with this ministry, its leaders, board or donors (write “None” if there are none)",
    );
    expect(DECLARATION_NO_CONFLICT).toBe(
      "I have no conflict of interest that prevents me from acting on this assessment.",
    );
    expect(DECLARATION_CONFLICT).toBe(
      "I have a conflict of interest that prevents me from acting on this assessment.",
    );
    expect(DECLARED_CONFLICT_MESSAGE).toBe(
      "You declared a conflict of interest, so you cannot act on this assessment. Your declaration has been recorded.",
    );
  });
});

describe("parseDeclaration", () => {
  it("reads a complete declaration", () => {
    expect(
      parseDeclaration({
        has_disqualifying_conflict: false,
        relationships: "  None ",
      }),
    ).toEqual({ hasDisqualifyingConflict: false, relationships: "None" });
  });

  it("returns null when none was sent", () => {
    expect(parseDeclaration(undefined)).toBeNull();
    expect(parseDeclaration(null)).toBeNull();
  });

  it("never reads a missing answer as no conflict", () => {
    for (const value of [
      { relationships: "None" },
      { has_disqualifying_conflict: null, relationships: "None" },
      { has_disqualifying_conflict: "false", relationships: "None" },
      { has_disqualifying_conflict: false, relationships: "   " },
      { has_disqualifying_conflict: false },
      "None",
      [],
    ]) {
      expect(() => parseDeclaration(value), JSON.stringify(value)).toThrow(
        DeclarationError,
      );
    }
  });

  it("caps the relationships text", () => {
    expect(() =>
      parseDeclaration({
        has_disqualifying_conflict: false,
        relationships: "x".repeat(2001),
      }),
    ).toThrow(/2,000/);
  });

  it("sends null, not false, when no answer is chosen", () => {
    expect(toDeclarationPayload("None", null)).toEqual({
      has_disqualifying_conflict: null,
      relationships: "None",
    });
    expect(toDeclarationPayload("None", "conflict")).toEqual({
      has_disqualifying_conflict: true,
      relationships: "None",
    });
  });

  it("maps a missing declaration to 400 and a declared conflict to 403", () => {
    expect(declarationErrorStatus(new DeclarationError())).toBe(400);
    expect(declarationErrorStatus(new DeclaredConflictError())).toBe(403);
    expect(declarationErrorStatus(new Error("other"))).toBeNull();
  });
});

describe("taking a declaration before an action", () => {
  const take = (declaration: unknown, required = true) =>
    takeDeclaration({
      admin: supabase.admin,
      applicationId: APP,
      declaration,
      profile,
      required,
      role: "assessment_lead",
      stage: "inquiry_approval",
      user,
    });

  it("hands a clear one to the action, which records it with itself", async () => {
    await expect(take(CLEAR)).resolves.toEqual({ relationships: "None" });
    expect(supabase.writes).toEqual([]);
  });

  it("records a declared conflict by itself, then refuses", async () => {
    await expect(take(CONFLICT)).rejects.toBeInstanceOf(DeclaredConflictError);
    expect(supabase.writes).toEqual([
      {
        table: "assessment_declarations",
        type: "insert",
        values: expect.objectContaining({
          application_id: APP,
          application_status: "inquiry_submitted",
          declarant_id: "user-1",
          declarant_name: "E2E Lead",
          has_disqualifying_conflict: true,
          relationships: CONFLICT.relationships,
          role: "assessment_lead",
          stage: "inquiry_approval",
        }),
      },
    ]);
  });

  it("refuses the action when the conflict cannot be recorded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    supabase.failing.add("assessment_declarations");

    await expect(take(CONFLICT)).rejects.toThrow(/could not be recorded/);
  });

  it("needs one, unless the database will look for an earlier one", async () => {
    await expect(take(undefined)).rejects.toBeInstanceOf(DeclarationError);
    await expect(take(undefined, false)).resolves.toBeNull();
  });
});

describe("what a declaration on record means", () => {
  const isClear = () => isClearOfConflict(supabase.admin, APP, "user-1");
  const act = () => assertNoDeclaredConflict(supabase.admin, APP, "user-1");

  it("someone who declared no conflict reads confidential answers", async () => {
    onRecord(["user-1", APP, false], ["user-1", "app-2", true]);

    expect(await isClear()).toBe(true);
    await expect(act()).resolves.toBeUndefined();
  });

  it("someone who has not declared does not read them, and may work", async () => {
    onRecord(["user-2", APP, false]);

    expect(await isClear()).toBe(false);
    await expect(act()).resolves.toBeUndefined();
  });

  it("someone who ever declared a conflict does neither, whatever they say later", async () => {
    onRecord(["user-1", APP, true], ["user-1", APP, false]);

    expect(await isClear()).toBe(false);
    await expect(act()).rejects.toBeInstanceOf(DeclaredConflictError);
  });

  it("a record that cannot be read is a no", async () => {
    onRecord(["user-1", APP, false]);
    supabase.failing.add("assessment_declarations");

    expect(await isClear()).toBe(false);
    await expect(act()).rejects.toThrow(/could not be read/);
  });
});

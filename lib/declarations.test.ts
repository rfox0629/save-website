// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import {
  DECLARATION_CONFLICT,
  DECLARATION_INTRO,
  DECLARATION_NO_CONFLICT,
  DECLARATION_RELATIONSHIPS_LABEL,
  DECLARED_CONFLICT_MESSAGE,
  DeclarationError,
  DeclaredConflictError,
  declarationErrorStatus,
  parseDeclaration,
  requireClearDeclaration,
  toDeclarationPayload,
} from "@/lib/declarations";

/**
 * Conflict-of-interest declarations (founder decision, December 2026). All
 * people and records here are fictional E2E fixtures.
 */

type Row = Record<string, unknown>;

/** A stand-in for the service-role client over one table. */
function fakeAdmin(rows: Row[] = [], options: { insertError?: string } = {}) {
  const inserted: Row[] = [];

  const admin = {
    from: (table: string) => {
      expect(table).toBe("assessment_declarations");

      return {
        insert: async (row: Row) => {
          if (options.insertError) {
            return { error: { message: options.insertError } };
          }

          inserted.push(row);
          rows.push(row);
          return { error: null };
        },
        select: () => {
          const filters: Array<[string, unknown]> = [];
          const query = {
            eq: (column: string, value: unknown) => {
              filters.push([column, value]);
              return query;
            },
            then: (resolve: (value: { count: number; error: null }) => void) =>
              resolve({
                count: rows.filter((row) =>
                  filters.every(([column, value]) => row[column] === value),
                ).length,
                error: null,
              }),
          };
          return query;
        },
      };
    },
  };

  return { admin: admin as never, inserted, rows };
}

const user = { email: "lead@example.test", id: "user-1" } as never;
const profile = { full_name: "E2E Lead", role: "admin" } as never;

function call(
  admin: never,
  declaration: unknown,
  overrides: Partial<Parameters<typeof requireClearDeclaration>[0]> = {},
) {
  return requireClearDeclaration({
    admin,
    applicationId: "app-1",
    applicationStatus: "inquiry_submitted",
    declaration,
    everyTime: true,
    profile,
    role: "assessment_lead",
    stage: "inquiry_approval",
    user,
    ...overrides,
  });
}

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

describe("requireClearDeclaration", () => {
  const clear = { has_disqualifying_conflict: false, relationships: "None" };
  const conflict = {
    has_disqualifying_conflict: true,
    relationships: "E2E: I serve on its board (fixture).",
  };

  it("records a clear declaration with an identity snapshot and lets the person act", async () => {
    const { admin, inserted } = fakeAdmin();

    await expect(call(admin, clear)).resolves.toBeUndefined();
    expect(inserted).toEqual([
      expect.objectContaining({
        application_id: "app-1",
        declarant_id: "user-1",
        has_disqualifying_conflict: false,
        relationships: "None",
        role: "assessment_lead",
        stage: "inquiry_approval",
      }),
    ]);
  });

  it("records a declared conflict, then refuses", async () => {
    const { admin, inserted } = fakeAdmin();

    await expect(call(admin, conflict)).rejects.toBeInstanceOf(
      DeclaredConflictError,
    );
    expect(inserted).toHaveLength(1);
    expect(inserted[0].has_disqualifying_conflict).toBe(true);
  });

  it("keeps refusing after a conflict, whatever is declared later", async () => {
    const { admin } = fakeAdmin([
      {
        application_id: "app-1",
        declarant_id: "user-1",
        has_disqualifying_conflict: true,
        role: "brief_author",
      },
    ]);

    await expect(call(admin, clear)).rejects.toBeInstanceOf(
      DeclaredConflictError,
    );
  });

  it("does not carry a conflict on one application to another", async () => {
    const { admin } = fakeAdmin([
      {
        application_id: "app-2",
        declarant_id: "user-1",
        has_disqualifying_conflict: true,
        role: "assessment_lead",
      },
    ]);

    await expect(call(admin, clear)).resolves.toBeUndefined();
  });

  it("needs a declaration with every request when everyTime is set", async () => {
    const { admin } = fakeAdmin([
      {
        application_id: "app-1",
        declarant_id: "user-1",
        has_disqualifying_conflict: false,
        role: "assessment_lead",
      },
    ]);

    await expect(call(admin, undefined)).rejects.toBeInstanceOf(
      DeclarationError,
    );
  });

  it("lets the author rely on their earlier clear declaration for this application", async () => {
    const author = {
      everyTime: false,
      role: "brief_author" as const,
      stage: "brief_authoring" as const,
    };

    await expect(
      call(fakeAdmin().admin, undefined, author),
    ).rejects.toBeInstanceOf(DeclarationError);

    const { admin, inserted } = fakeAdmin([
      {
        application_id: "app-1",
        declarant_id: "user-1",
        has_disqualifying_conflict: false,
        role: "brief_author",
      },
    ]);

    await expect(call(admin, undefined, author)).resolves.toBeUndefined();
    expect(inserted).toHaveLength(0);
  });

  it("takes no action when the declaration cannot be recorded", async () => {
    const { admin } = fakeAdmin([], { insertError: "E2E failure" });

    await expect(call(admin, clear)).rejects.toThrow(/could not be recorded/);
  });
});

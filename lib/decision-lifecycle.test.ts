import { describe, expect, it } from "vitest";

import { toActorIdentity } from "@/lib/attribution";
import { assertCompletedAssessment } from "@/lib/decision-shared";

/**
 * SAVE's formal decision is its own act, in a named person's words. What a
 * review, a decision and a publication each need first is enforced, and
 * tested, in the database: supabase/tests/assessment-integrity.test.sql.
 */

describe("formal SAVE decision", () => {
  it("records a completed assessment, and never a decline", () => {
    expect(assertCompletedAssessment("approved")).toBe("approved");
    expect(() => assertCompletedAssessment("declined")).toThrow(
      /takes two people/,
    );
    expect(() =>
      assertCompletedAssessment("Recommended with Conditions"),
    ).toThrow();
    expect(() => assertCompletedAssessment(null)).toThrow();
  });

  /**
   * A score is not a decision. There is no path from a number to a recorded
   * judgement — someone has to make it.
   */
  it("cannot be derived from a score", () => {
    expect(() => assertCompletedAssessment(78)).toThrow();
    expect(() => assertCompletedAssessment("78")).toThrow();
    expect(() => assertCompletedAssessment("advance")).toThrow();
  });
});

describe("staff display names", () => {
  const user = { email: "reviewer@savestandard.org", id: "user-1" };

  it("prefers the profile field over auth metadata", () => {
    expect(
      toActorIdentity(
        { ...user, user_metadata: { full_name: "Stale Metadata Name" } },
        { display_name: "Current Profile Name" },
      ).name,
    ).toBe("Current Profile Name");
  });

  it("falls back to auth metadata when the profile has none", () => {
    expect(
      toActorIdentity(
        { ...user, user_metadata: { full_name: "Metadata Name" } },
        { display_name: null },
      ).name,
    ).toBe("Metadata Name");
  });

  it("stays null rather than inventing a name", () => {
    expect(toActorIdentity(user, null).name).toBeNull();
  });

  it("keeps the email and id regardless", () => {
    const identity = toActorIdentity(user, { display_name: "A Reviewer" });

    expect(identity.email).toBe("reviewer@savestandard.org");
    expect(identity.id).toBe("user-1");
  });
});

import { describe, expect, it } from "vitest";

import {
  formatDay,
  getAssessmentValidity,
  toBriefValidity,
} from "@/lib/validity";

describe("how long an assessment stands (M-5)", () => {
  // The same table as supabase/tests/donor-access-and-validity.test.sql, so the
  // dates shown and the dates the database applies are the same.
  it.each([
    [
      "2027-01-10T15:00:00Z",
      "2027-01-10",
      "2027-01-10",
      "2028-01-10",
      "2028-04-09",
      "current",
    ],
    [
      "2027-01-10T15:00:00Z",
      "2028-01-09",
      "2027-01-10",
      "2028-01-10",
      "2028-04-09",
      "current",
    ],
    [
      "2027-01-10T15:00:00Z",
      "2028-01-10",
      "2027-01-10",
      "2028-01-10",
      "2028-04-09",
      "review_due",
    ],
    [
      "2027-01-10T15:00:00Z",
      "2028-04-08",
      "2027-01-10",
      "2028-01-10",
      "2028-04-09",
      "review_due",
    ],
    [
      "2027-01-10T15:00:00Z",
      "2028-04-09",
      "2027-01-10",
      "2028-01-10",
      "2028-04-09",
      "expired",
    ],
    [
      "2028-02-29T00:00:00Z",
      "2029-02-27",
      "2028-02-29",
      "2029-02-28",
      "2029-05-29",
      "current",
    ],
    [
      "2028-02-29T00:00:00Z",
      "2029-02-28",
      "2028-02-29",
      "2029-02-28",
      "2029-05-29",
      "review_due",
    ],
    [
      "2027-06-30T23:59:59Z",
      "2028-06-30",
      "2027-06-30",
      "2028-06-30",
      "2028-09-28",
      "review_due",
    ],
    [
      "2027-06-30T23:30:00-05:00",
      "2028-06-30",
      "2027-07-01",
      "2028-07-01",
      "2028-09-29",
      "current",
    ],
  ])(
    "decided %s, read %s",
    (decided, today, assessedOn, nextReviewOn, withdrawnOn, status) => {
      // The first and the last moment of the day read the same.
      for (const time of ["00:00:00.000", "23:59:59.999"]) {
        expect(
          getAssessmentValidity(decided, new Date(`${today}T${time}Z`)),
        ).toEqual({ assessedOn, nextReviewOn, status, withdrawnOn });
      }
    },
  );

  it("is nothing without a decision", () => {
    expect(getAssessmentValidity(null)).toBeNull();
    expect(getAssessmentValidity("not a date")).toBeNull();
  });

  it("is never shown to donors once out of date", () => {
    const at = (day: string) =>
      toBriefValidity(
        getAssessmentValidity("2027-01-10T15:00:00Z", new Date(day)),
      );

    expect(at("2028-04-08")).toEqual({
      assessedOn: "2027-01-10",
      nextReviewOn: "2028-01-10",
      status: "review_due",
    });
    expect(at("2028-04-09")).toBeNull();
    expect(toBriefValidity(null)).toBeNull();
  });

  it("writes a day in full, in no particular time zone", () => {
    expect(formatDay("2028-01-10")).toBe("January 10, 2028");
  });
});

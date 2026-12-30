import { describe, expect, it } from "vitest";

import { resolveCycleYear } from "@/lib/cycle-year";

describe("cycle year value", () => {
  it("uses the calendar year of the advancement, not of submission", () => {
    expect(resolveCycleYear(new Date("2026-07-04T12:00:00Z"))).toBe(2026);
    // Submitted December 2026, advanced January 2027 => cycle 2027.
    expect(resolveCycleYear(new Date("2027-01-04T09:30:00"))).toBe(2027);
    // And the last day of the old year still belongs to the old cycle.
    expect(resolveCycleYear(new Date("2026-12-31T23:00:00"))).toBe(2026);
  });
});

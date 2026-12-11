import { describe, expect, it } from "vitest";

import {
  FILES_990_OPTIONS,
  inquiryStepSchemas,
  ORDINATION_STATUS_OPTIONS,
  fruitAndReachSchema,
  leadershipSchema,
} from "@/lib/inquiry";
import { mapDraftToPersistence } from "@/lib/inquiry-persistence";

/**
 * Inquiry form fixes (December 2026): "Licensed" with its licensing body,
 * the 990-N e-Postcard, and annual reach split from interactions. No scoring
 * rule changes. All values are fictional E2E fixtures.
 */

describe("ordination options", () => {
  it("offers Licensed", () => {
    expect(ORDINATION_STATUS_OPTIONS).toContain("Licensed");
    expect(
      leadershipSchema.shape.ordination_status.safeParse("Licensed").success,
    ).toBe(true);
  });
});

describe("the leadership step", () => {
  const leadership = {
    board_compensated: "None compensated",
    board_size: 5,
    lead_name: "E2E Lead",
    theological_education: "Certificate",
    years_in_role: 4,
  };

  it("asks for the licensing body at the step itself", () => {
    const result = inquiryStepSchemas[1].safeParse({
      ...leadership,
      ordination_status: "Licensed",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual([
      "licensing_body",
    ]);
    expect(
      inquiryStepSchemas[1].safeParse({
        ...leadership,
        licensing_body: "E2E Licensing Council",
        ordination_status: "Licensed",
      }).success,
    ).toBe(true);
  });
});

describe("990 filing", () => {
  it("offers the 990-N e-Postcard and keeps the ministry's own answer", () => {
    expect(FILES_990_OPTIONS).toContain("990-N (e-Postcard)");

    const rows = mapDraftToPersistence({ files_990: "990-N (e-Postcard)" });

    // The Yes/No column cannot hold it; the raw answer keeps it.
    expect(rows.inquiryResponse.files_990).toBeNull();
    expect(rows.inquiryResponse.raw_data.files_990).toBe("990-N (e-Postcard)");
    expect(
      mapDraftToPersistence({ files_990: "Yes" }).inquiryResponse.files_990,
    ).toBe(true);
  });
});

describe("annual reach and interactions", () => {
  const reach = {
    annual_reach: 120,
    has_references: true,
    key_metric: "E2E metric",
  };

  it("keeps interactions optional", () => {
    for (const value of [undefined, "", null, Number.NaN]) {
      const result = fruitAndReachSchema.safeParse({
        ...reach,
        annual_interactions: value,
      });
      expect(result.success, String(value)).toBe(true);
      expect(result.data?.annual_interactions).toBeUndefined();
    }
  });

  it("accepts a whole number and refuses a negative one", () => {
    expect(
      fruitAndReachSchema.safeParse({ ...reach, annual_interactions: 900 }).data
        ?.annual_interactions,
    ).toBe(900);
    expect(
      fruitAndReachSchema.safeParse({ ...reach, annual_interactions: -1 })
        .success,
    ).toBe(false);
  });

  it("stores interactions and the licensing body in the raw answers, blank as null", () => {
    expect(
      mapDraftToPersistence({ annual_interactions: 900 }).inquiryResponse
        .raw_data.annual_interactions,
    ).toBe(900);
    expect(
      mapDraftToPersistence({}).inquiryResponse.raw_data.annual_interactions,
    ).toBeNull();
    expect(
      mapDraftToPersistence({ licensing_body: "E2E Licensing Council" })
        .inquiryResponse.raw_data.licensing_body,
    ).toBe("E2E Licensing Council");
  });
});

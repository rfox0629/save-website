import { describe, expect, it } from "vitest";

import type { VettingResponse } from "@/lib/supabase/types";
import { buildInquiryContext } from "@/lib/vetting-inquiry-context";

describe("the church partner questions", () => {
  const shown = (raw_data: Record<string, string>) =>
    buildInquiryContext({
      inquiry: null,
      organization: null,
      vetting: { raw_data } as unknown as VettingResponse,
    }).churchPartners;

  it("stay visible whichever stored detail they hold", () => {
    expect(shown({})).toBe(false);
    expect(shown({ partner_1_name: "" })).toBe(false);
    expect(shown({ partner_1_name: "E2E Fixture Church" })).toBe(true);
    expect(shown({ partner_2_contact: "pastor@example.test" })).toBe(true);
  });
});

import { describe, expect, it } from "vitest";

import { isAiWrittenCheck } from "@/lib/evidence-classes";

describe("AI-written external checks (P-2)", () => {
  it("labels AI results until a reviewer records the check", () => {
    const check = { checked_by: null, source: "news_search", summary: "text" };
    expect(isAiWrittenCheck(check)).toBe(true);
    expect(isAiWrittenCheck({ ...check, checked_by: "reviewer" })).toBe(false);
    expect(isAiWrittenCheck({ ...check, summary: null })).toBe(false);
    expect(isAiWrittenCheck({ ...check, source: "irs_teos" })).toBe(false);
  });
});

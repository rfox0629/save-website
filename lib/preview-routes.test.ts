import { describe, expect, it } from "vitest";

import { previewViewQuery } from "@/lib/preview-routes";

describe("previewViewQuery", () => {
  it("keeps the view and slug an old preview address carried", () => {
    expect(previewViewQuery({ slug: "demonstration", view: "brief" })).toBe(
      "?view=brief&slug=demonstration",
    );
    expect(previewViewQuery({ view: "inquiry" })).toBe("?view=inquiry");
    expect(previewViewQuery({})).toBe("");
    expect(previewViewQuery()).toBe("");
  });

  it("drops anything that is not a plain view or slug", () => {
    expect(previewViewQuery({ view: "https://example.test" })).toBe("");
    expect(previewViewQuery({ view: "brief&next=/admin" })).toBe("");
    expect(previewViewQuery({ slug: "../x" })).toBe("");
  });
});

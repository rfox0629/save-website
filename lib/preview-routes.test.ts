import { describe, expect, it } from "vitest";

import { previewPageTitle, previewViewQuery } from "@/lib/preview-routes";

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

describe("previewPageTitle", () => {
  it("never calls the Current Stage a demonstration", () => {
    expect(previewPageTitle("current", "ministry")).toBe(
      "Current stage · Ministry · SAVE Standard",
    );
    expect(previewPageTitle("current", "staff")).toBe(
      "Current stage · Staff · SAVE Standard",
    );
    expect(previewPageTitle("current", "donor")).toBe(
      "Current stage · Donor · SAVE Standard",
    );
  });

  it("names the completed experience as a demonstration", () => {
    expect(previewPageTitle("demo", "ministry")).toBe(
      "Demonstration · Ministry · SAVE Standard",
    );
    expect(previewPageTitle("demo", "donor")).toBe(
      "Demonstration · Donor · SAVE Standard",
    );
  });

  it("leaves out a perspective it does not know", () => {
    expect(previewPageTitle("current", "admin")).toBe(
      "Current stage · SAVE Standard",
    );
    expect(previewPageTitle("demo", "constructor")).toBe(
      "Demonstration · SAVE Standard",
    );
    expect(previewPageTitle("demo", "__proto__")).toBe(
      "Demonstration · SAVE Standard",
    );
  });
});

import { describe, expect, it } from "vitest";

import { safeRedirectPath } from "@/lib/safe-redirect";

describe("safeRedirectPath", () => {
  it("keeps same-site paths with query and hash", () => {
    expect(safeRedirectPath("/portal")).toBe("/portal");
    expect(safeRedirectPath("/applications/abc?tab=brief#x")).toBe(
      "/applications/abc?tab=brief#x",
    );
  });

  it.each([
    "https://evil.example/portal",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "javascript:alert(1)",
    "portal",
    "/\nevil",
    "",
  ])("refuses %s", (value) => {
    expect(safeRedirectPath(value)).toBeNull();
    expect(safeRedirectPath(value, "/portal")).toBe("/portal");
  });

  it("falls back when nothing is supplied", () => {
    expect(safeRedirectPath(undefined, "/portal")).toBe("/portal");
    expect(safeRedirectPath(null)).toBeNull();
  });
});

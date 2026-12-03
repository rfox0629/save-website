import { describe, expect, it } from "vitest";

import { isWebUrl } from "./web-url";

describe("isWebUrl", () => {
  it("accepts http and https addresses", () => {
    expect(isWebUrl("https://usamissionaries.org")).toBe(true);
    expect(isWebUrl("http://example.org/about")).toBe(true);
  });

  it("refuses script and data schemes and non-URLs", () => {
    expect(isWebUrl("javascript:alert(1)")).toBe(false);
    expect(isWebUrl("JAVASCRIPT:alert(1)")).toBe(false);
    expect(isWebUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isWebUrl("example.org")).toBe(false);
    expect(isWebUrl("")).toBe(false);
    expect(isWebUrl(null)).toBe(false);
  });
});

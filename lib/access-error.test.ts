import { describe, expect, it } from "vitest";

import { accessErrorStatus, ForbiddenError } from "./access-error";

describe("accessErrorStatus", () => {
  it("maps the access errors to their HTTP statuses", () => {
    expect(accessErrorStatus(new Error("Unauthorized"))).toBe(401);
    expect(accessErrorStatus(new Error("Forbidden"))).toBe(403);
  });

  it("leaves every other error to the route", () => {
    expect(accessErrorStatus(new Error("No donor brief exists"))).toBeNull();
    expect(accessErrorStatus("Unauthorized")).toBeNull();
    expect(accessErrorStatus(null)).toBeNull();
  });

  it("answers a ForbiddenError 403 and keeps its message", () => {
    const error = new ForbiddenError("Only a SAVE administrator can do this.");

    expect(accessErrorStatus(error)).toBe(403);
    expect(error.message).toBe("Only a SAVE administrator can do this.");
  });
});

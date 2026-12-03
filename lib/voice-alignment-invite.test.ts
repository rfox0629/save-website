import { describe, expect, it } from "vitest";

import {
  getInviteState,
  isInviteExpired,
  responseErrorStatus,
} from "./voice-alignment-invite";

const NOW = new Date("2026-12-03T12:00:00.000Z");

describe("isInviteExpired", () => {
  it("is open until its expiry time, and closed from then on", () => {
    expect(isInviteExpired("2026-12-03T12:00:01.000Z", NOW)).toBe(false);
    expect(isInviteExpired("2026-12-03T12:00:00.000Z", NOW)).toBe(true);
    expect(isInviteExpired("2026-11-01T00:00:00.000Z", NOW)).toBe(true);
  });

  it("treats an unreadable expiry as expired", () => {
    expect(isInviteExpired("not a date", NOW)).toBe(true);
  });

  it("treats no recorded expiry (before the migration) as open", () => {
    expect(isInviteExpired(null, NOW)).toBe(false);
    expect(isInviteExpired(undefined, NOW)).toBe(false);
  });
});

describe("getInviteState", () => {
  const past = "2026-11-01T00:00:00.000Z";
  const future = "2027-01-01T00:00:00.000Z";

  it("an answered invitation stays answered, expired or not", () => {
    expect(
      getInviteState({ expires_at: past, status: "responded" }, false, NOW),
    ).toBe("responded");
    expect(
      getInviteState({ expires_at: past, status: "pending" }, true, NOW),
    ).toBe("responded");
  });

  it("an unanswered invitation is open or expired by its expiry", () => {
    expect(
      getInviteState({ expires_at: future, status: "pending" }, false, NOW),
    ).toBe("open");
    expect(
      getInviteState({ expires_at: past, status: "pending" }, false, NOW),
    ).toBe("expired");
  });
});

describe("responseErrorStatus", () => {
  it("answers each refusal with its own status", () => {
    expect(responseErrorStatus("expired")).toBe(410);
    expect(responseErrorStatus("not_found")).toBe(404);
    expect(responseErrorStatus("responded")).toBe(409);
    expect(responseErrorStatus("invalid")).toBe(400);
  });
});

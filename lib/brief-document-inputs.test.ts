import { describe, expect, it } from "vitest";

import {
  buildBriefFromInputs,
  sortChecks,
  withRecord,
} from "@/lib/brief-document-inputs";
import { briefInputs } from "@/lib/supabase.fixture";

/** What a Brief is made of, and the order the database returns it in. */

const check = (id: string, checked_at: string | null) => ({
  checked_at,
  id,
  raw_status: null,
  recorded_by_reviewer: false,
  source: "website",
  status: "pass",
});

describe("a Brief's inputs", () => {
  it("lists checks newest first, ties by id, undated ones last", () => {
    const day = "2026-12-01T00:00:00.000Z";
    const later = "2026-12-01T00:00:00.001Z";

    expect(
      sortChecks([
        check("a", null),
        check("c", day),
        check("b", day),
        check("d", later),
      ]).map(({ id }) => id),
    ).toEqual(["d", "b", "c", "a"]);
  });

  it("makes no document before there is a draft", () => {
    expect(buildBriefFromInputs(briefInputs({ brief: null }))).toBeNull();
  });

  it("shows donors diligence that rests on the record, not on the wording", () => {
    const done = (change: Parameters<typeof withRecord>[1]) =>
      (buildBriefFromInputs(withRecord(briefInputs(), change))?.diligence ?? [])
        .filter((line) => line.done)
        .map((line) => line.label);

    expect(done({ open_flags: 0 })).toEqual(
      expect.arrayContaining(done({ open_flags: 1 })),
    );
    expect(done({ open_flags: 0 })).not.toEqual(done({ open_flags: 1 }));
  });
});

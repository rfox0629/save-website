// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { HISTORY_TITLE } from "@/lib/assessment-history";
import { RECOMMENDATION_LEVELS } from "@/lib/brief-shared";
import { SCORE_THRESHOLDS } from "@/lib/recommendation-thresholds";
import { CATEGORY_MAX_POINTS } from "@/lib/score-override";

/**
 * SAVE's four levels, its thresholds and the category maxima are enforced
 * twice: by the server, and by the database, which has the last word. They are
 * the founder's methodology, so the two must never drift apart.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const migration = (name: string) =>
  readFileSync(
    path.join(__dirname, "../supabase/migrations", `${name}.sql`),
    "utf8",
  );
const history = migration(
  "20261230120000_assessment_history_and_evidence_lock",
);
const decline = migration("20270101120000_declining_takes_two_people");
const changes = migration("20261230130000_atomic_assessment_changes");

/** The part of a migration from `start` to the next `end`. */
function section(sql: string, start: string, end: string) {
  const from = sql.indexOf(start);
  expect(from).toBeGreaterThan(-1);

  return sql.slice(from, sql.indexOf(end, from));
}

const quoted = (sql: string) =>
  Array.from(sql.matchAll(/'([^']+)'/g), ([, value]) => value);

describe("the database agrees with the app", () => {
  it("on the four levels", () => {
    expect(quoted(section(history, "recommendation_level in (", ")"))).toEqual([
      ...RECOMMENDATION_LEVELS,
    ]);
  });

  it("on the score thresholds", () => {
    const levels = Array.from(
      section(
        changes,
        "create or replace function app_private.score_indicated_level",
        "$$;",
      ).matchAll(/p_score >= (\d+) then '([^']+)'/g),
      ([, score, level]) => [level, Number(score)],
    );

    expect(levels).toEqual([
      ["Strongly Recommended", SCORE_THRESHOLDS.stronglyRecommended],
      ["Recommended", SCORE_THRESHOLDS.recommended],
      [
        "Recommended with Conditions",
        SCORE_THRESHOLDS.recommendedWithConditions,
      ],
    ]);
  });

  it("on each category's maximum", () => {
    const maxima = Array.from(
      section(
        changes,
        "create or replace function app_private.score_category_max",
        "$$;",
      ).matchAll(/when '(\w+)' then (\d+)/g),
      ([, category, max]) => [category, Number(max)],
    );

    expect(Object.fromEntries(maxima)).toEqual(CATEGORY_MAX_POINTS);
  });

  it("on what the history names in words", () => {
    expect(
      quoted(
        section(
          decline,
          "add constraint staff_audit_events_action_check",
          "));",
        ),
      ).sort(),
    ).toEqual(Object.keys(HISTORY_TITLE).sort());
  });
});

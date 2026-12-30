// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getAssessmentHistory } from "@/lib/assessment-history";
import { APP, supabase } from "@/lib/supabase.fixture";

/** One list of what happened to an assessment, from five append-only tables. */

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const at = (day: number) => `2026-12-0${day}T12:00:00.000Z`;

function audit(day: number, action: string, change: Record<string, unknown>) {
  return {
    action,
    actor_email: "e2e@example.test",
    actor_id: "reviewer-1",
    actor_name: "E2E Reviewer",
    application_id: APP,
    details: {},
    id: `audit-${day}`,
    occurred_at: at(day),
    reason: null,
    subject_label: null,
    ...change,
  };
}

beforeEach(() => {
  supabase.reset();
  supabase.tables = {
    assessment_declarations: [
      {
        application_id: APP,
        declarant_name: "E2E Reviewer",
        declared_at: at(2),
        has_disqualifying_conflict: false,
        id: "declaration-1",
        role: "second_reviewer",
      },
    ],
    brief_approval_events: [
      {
        actor_name: "E2E Reviewer",
        application_id: APP,
        created_at: at(3),
        event: "approved",
        id: "approval-1",
        reason: null,
        version_id: "version-1",
      },
    ],
    brief_versions: [
      {
        application_id: APP,
        created_actor_name: "E2E Author",
        created_at: at(1),
        id: "version-1",
        reason: "First draft",
        version: 1,
      },
    ],
    staff_audit_events: [
      audit(4, "score_overridden", {
        details: {
          category: "governance",
          from: 9,
          indicated_to: "Recommended",
          to: 15,
          total_from: 66,
          total_to: 72,
        },
        reason: "E2E: the bylaws show it.",
      }),
      audit(5, "evaluation_recorded", {
        actor_email: null,
        actor_id: null,
        actor_name: null,
        details: {
          hard_stop: true,
          incomplete: ["website"],
          total_from: 72,
          total_to: 70,
        },
      }),
    ],
  };
});

describe("getAssessmentHistory", () => {
  it("lists who did what and why, newest first", async () => {
    const entries = await getAssessmentHistory(APP);

    expect(
      entries.map(({ by, detail, reason, what }) => [what, by, detail, reason]),
    ).toEqual([
      [
        "Evaluation recorded",
        "SAVE's automatic evaluation",
        "Total: 72 → 70. Hard stop. Did not finish, earlier result kept: Website",
        null,
      ],
      [
        "Score overridden",
        "E2E Reviewer",
        "Governance: 9 → 15. Total: 66 → 72 (Recommended)",
        "E2E: the bylaws show it.",
      ],
      ["Brief approved", "E2E Reviewer", "Version 1", null],
      [
        "No conflict of interest declared",
        "E2E Reviewer",
        "As second reviewer",
        null,
      ],
      ["Brief version saved", "E2E Author", "Version 1", "First draft"],
    ]);
  });

  it("never shows a history with a part missing", async () => {
    supabase.failing.add("brief_approval_events");

    await expect(getAssessmentHistory(APP)).rejects.toThrow(
      /could not be read/,
    );
  });
});

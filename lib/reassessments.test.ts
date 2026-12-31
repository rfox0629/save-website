// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/review", () => ({
  requireReviewerPageAccess: async () => ({ user: { id: "user-1" } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ order: async () => ({ data: rows, error: null }) }),
    }),
    rpc: async () => ({ data: closed, error: null }),
  }),
}));

import { getReassessments } from "@/lib/reassessments";

/** The staff list of published assessments (M-5). All data is fictional. */

/** Assessments this person declared a conflict on. */
const closed: string[] = [];

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

function row(
  name: string,
  decidedDaysAgo: number,
  change: { events?: string[]; published?: boolean; reopened?: boolean } = {},
) {
  return {
    application: {
      decision_date: daysAgo(decidedDaysAgo),
      evidence_reopened_at: change.reopened ? daysAgo(1) : null,
      organization: { legal_name: `E2E ${name}` },
    },
    application_id: name,
    events: (change.events ?? ["published"]).map((event) => ({
      created_at: daysAgo(1),
      event,
      reason: event === "withdrawn" ? "E2E fixture reason" : null,
    })),
    published: change.published ?? true,
  };
}

const rows = [
  row("current", 30),
  row("never published", 30, { events: ["approved"], published: false }),
  row("withdrawn", 30, {
    events: ["withdrawn", "published"],
    published: false,
    reopened: true,
  }),
  row("due", 380),
  row("overdue", 460),
  row("overdue and taken down", 470, {
    events: ["unpublished", "published"],
    published: false,
  }),
];

describe("getReassessments", () => {
  it("lists what SAVE has published, most urgent first", async () => {
    const list = await getReassessments();

    expect(list.map((item) => [item.applicationId, item.state])).toEqual([
      ["overdue and taken down", "overdue"],
      ["overdue", "overdue"],
      ["due", "due"],
      ["withdrawn", "withdrawn"],
      ["current", "current"],
    ]);
    expect(list[3]).toMatchObject({
      validity: null,
      withdrawal: { reason: "E2E fixture reason" },
    });
    expect(list[2].withdrawal).toBeNull();
  });

  it("keeps the reason from someone who declared a conflict", async () => {
    closed.push("withdrawn");
    const list = await getReassessments();
    closed.pop();

    expect(list[3].withdrawal).toMatchObject({ reason: null });
  });
});

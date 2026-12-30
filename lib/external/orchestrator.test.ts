// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BriefInputCheck } from "@/lib/brief-document-inputs";
import type { CheckRow } from "@/lib/external/check-row";
import { runFullVetting } from "@/lib/external/orchestrator";
import {
  APP,
  briefInputs,
  FIXTURE_ACTOR,
  supabase,
} from "@/lib/supabase.fixture";

/**
 * SAVE's evaluation: the lookups write nothing, and everything they lead to is
 * recorded in one database call (USA-381). A lookup that fails, or that is not
 * connected, never takes the place of evidence SAVE already has. All data is
 * fictional.
 */

const lookup = vi.hoisted(() => ({
  charityNavigator: vi.fn(),
  ecfa: vi.fn(),
  irs: vi.fn(),
  news: vi.fn(),
  website: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});
vi.mock("@/lib/external/irs", () => ({ checkIRS: lookup.irs }));
vi.mock("@/lib/external/charityNavigator", () => ({
  checkCharityNavigator: lookup.charityNavigator,
}));
vi.mock("@/lib/external/reputationCheck", () => ({
  searchEcfa: lookup.ecfa,
  searchNews: lookup.news,
}));
vi.mock("@/lib/external/websiteCheck", () => ({
  checkWebsite: lookup.website,
}));
vi.mock("@/lib/external/documentAnalysis", () => ({
  analyzeDocument: vi.fn(),
  getDocumentAnalysis: () => null,
}));

function result(
  source: string,
  status: CheckRow["status"],
  raw: CheckRow["raw_result"] = {},
): CheckRow {
  return {
    raw_result: raw,
    score_impact: null,
    source,
    status,
    summary: `E2E fixture: ${source} ${status}.`,
  };
}

function earlier(
  source: string,
  change: Partial<BriefInputCheck> = {},
): BriefInputCheck {
  return {
    checked_at: "2026-11-20T00:00:00.000Z",
    id: `earlier-${source}`,
    raw_status: null,
    recorded_by_reviewer: false,
    source,
    status: "pass",
    ...change,
  };
}

/** Runs it, and returns what the database was asked to record. */
async function evaluate() {
  await runFullVetting(APP, FIXTURE_ACTOR);
  const call = supabase.onlyCall("assessment_record_evaluation");

  return {
    plan: call.p_plan!.inputs,
    results: call.p_results as {
      checks: Array<CheckRow & { id: string }>;
      flags: Array<{ flag_code: string }>;
      incomplete: string[];
      replaces: string[];
      score: { is_hard_stop: boolean; total_score: number };
    },
  };
}

beforeEach(() => {
  supabase.reset();
  supabase.tables.applications = [
    {
      documents: [],
      external_checks: [],
      id: APP,
      inquiry_responses: { raw_data: {} },
      organizations: {
        ein: "00-0000000",
        legal_name: "E2E Fixture Ministry",
        website_url: "https://ministry.example.test",
      },
      risk_flags: [],
      vetting_responses: { raw_data: {} },
    },
  ];
  lookup.irs.mockResolvedValue([result("irs_teos", "pass")]);
  lookup.charityNavigator.mockResolvedValue([
    result("charity_navigator", "not_applicable"),
  ]);
  lookup.ecfa.mockResolvedValue([result("ecfa_search", "not_applicable")]);
  lookup.news.mockResolvedValue([result("news_search", "pass")]);
  lookup.website.mockResolvedValue([result("website", "pass")]);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("runFullVetting", () => {
  it("records the checks, the score, the flags and the stage in one call", async () => {
    supabase.inputs = briefInputs({ checks: [earlier("website")] });
    const { plan, results } = await evaluate();

    expect(results.checks.map((check) => check.source).sort()).toEqual([
      "charity_navigator",
      "ecfa_search",
      "irs_teos",
      "news_search",
      "website",
    ]);
    expect(results.replaces).toEqual(["earlier-website"]);
    expect(results.incomplete).toEqual([]);
    expect(plan.checks).toHaveLength(5);
    expect(plan.record).toMatchObject({
      application_status: "under_review",
      open_flags: 1 + results.flags.length,
      scores: 2,
    });
    expect(supabase.onlyCall("assessment_record_evaluation").p_actor).toBe(
      FIXTURE_ACTOR,
    );
    expect(supabase.writes).toEqual([]);
  });

  it("keeps the earlier result of a lookup that fails, and names it", async () => {
    supabase.inputs = briefInputs({ checks: [earlier("irs_teos")] });
    lookup.irs.mockRejectedValue(new Error("E2E: the IRS did not answer"));
    const { plan, results } = await evaluate();

    expect(results.incomplete).toEqual(["irs_teos"]);
    expect(results.replaces).toEqual([]);
    expect(plan.checks).toContainEqual(earlier("irs_teos"));
  });

  it("never replaces a result with one that says the lookup did not run", async () => {
    supabase.inputs = briefInputs({ checks: [earlier("charity_navigator")] });
    lookup.charityNavigator.mockResolvedValue([
      result("charity_navigator", "not_applicable", {
        status: "not_configured",
      }),
    ]);
    const { plan, results } = await evaluate();

    expect(results.replaces).toEqual([]);
    expect(
      plan.checks.filter((check) => check.source === "charity_navigator"),
    ).toEqual([earlier("charity_navigator")]);
  });

  it("keeps what a reviewer recorded beside the new result", async () => {
    const byHand = earlier("news_search", {
      recorded_by_reviewer: true,
      status: "flag",
    });
    supabase.inputs = briefInputs({ checks: [byHand] });
    const { plan, results } = await evaluate();

    expect(results.replaces).toEqual([]);
    expect(
      plan.checks.filter((check) => check.source === "news_search"),
    ).toEqual([expect.objectContaining({ status: "pass" }), byHand]);
  });

  it("calls a revoked tax status a hard stop", async () => {
    lookup.irs.mockResolvedValue([result("irs_teos", "fail")]);
    const { plan, results } = await evaluate();

    expect(results.score.is_hard_stop).toBe(true);
    expect(plan.record.application_status).toBe("hard_stop");
  });

  it("never moves an application SAVE has decided", async () => {
    const inputs = briefInputs();
    supabase.inputs = {
      ...inputs,
      record: { ...inputs.record, application_status: "approved" },
    };

    expect((await evaluate()).plan.record.application_status).toBe("approved");
  });

  it("raises a flag once, however often it runs", async () => {
    const first = await evaluate();
    const code = first.results.flags[0].flag_code;
    supabase.calls = [];
    supabase.tables.applications[0].risk_flags = [
      { flag_code: code, severity: "medium" },
    ];
    const second = await evaluate();

    expect(second.results.flags.map((flag) => flag.flag_code)).not.toContain(
      code,
    );
    expect(second.results.flags).toHaveLength(first.results.flags.length - 1);
  });

  it("records nothing before the ministry has submitted its application", async () => {
    supabase.tables.applications[0].vetting_responses = null;

    await expect(runFullVetting(APP, FIXTURE_ACTOR)).rejects.toThrow(
      /not submitted its application/,
    );
    expect(supabase.calls).toEqual([]);
    expect(supabase.writes).toEqual([]);
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The shorter Complete Application (M-8): opening and saving it, or the
 * inquiry before it, never erases an earlier answer, and the same answers earn
 * exactly the score they earned before.
 */

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  errors: {} as Record<string, { message: string } | null>,
  rows: {} as Record<string, Record<string, unknown> | null>,
  upserts: [] as Record<string, unknown>[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/view-mode", () => ({
  getViewerContext: async () => ({
    canPreview: false,
    currentViewMode: "ministry",
    organizationId: "org-fixture",
    realRole: "ministry",
    userId: "user-fixture",
  }),
}));

function client() {
  return {
    from(table: string) {
      const query: Record<string, unknown> = {};
      const chain = () => query;

      Object.assign(query, {
        eq: chain,
        limit: chain,
        maybeSingle: async () => ({
          data: db.errors[table] ? null : (db.rows[table] ?? null),
          error: db.errors[table] ?? null,
        }),
        order: chain,
        select: chain,
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(resolve),
        update: chain,
        upsert: (row: Row) => {
          db.upserts.push(row);
          return query;
        },
      });

      return query;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: () => client() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => client() }));

import { loadInquiryDraft, saveInquiryDraft } from "@/app/actions/inquiry";
import {
  loadVettingDraft,
  saveVettingDraft,
  submitVetting,
} from "@/app/actions/vetting";
import { inquiryFormSchema } from "@/lib/inquiry";
import { runScoringEngine } from "@/lib/scoring/engine";
import {
  RETIRED_VETTING_QUESTIONS,
  vettingStepFields,
  type VettingFormValues,
} from "@/lib/vetting";
import { completeVettingAnswers } from "@/lib/vetting-answers.fixture";

/** The 35 scored questions of the approved crosswalk, by the field asked. */
const SCORED_INQUIRY = {
  "A-15": "board_size",
  "A-18": "scripture_position",
  "A-19": "gospel_clarity",
  "A-21": "doctrinal_statement_public",
  "A-24": "audit_level",
  "A-25": "board_approved_budget",
};
const SCORED_APPLICATION = {
  "B-2": "leader_marital_status",
  "B-3": "leader_accountability",
  "B-4": "decision_making_model",
  "B-5": "compensation_set_by_board",
  "B-6": "leadership_conflict_notes",
  "B-7": "board_confrontation_willingness",
  "B-8": "doctrinal_affirmation_required",
  "B-11": "syncretism_practice",
  "B-13": "independent_board_count",
  "B-14": "family_on_board",
  "B-15": "board_meeting_frequency",
  "B-17": "conflict_of_interest_policy",
  "B-18": "whistleblower_policy",
  "B-19": "annual_ed_review",
  "B-20": "program_expense_pct",
  "B-22": "reserve_fund_level",
  "B-24": "recent_deficit",
  "B-25": "restricted_funds_tracked",
  "B-26": "restricted_funds_misused",
  "B-29": "theory_of_change",
  "B-30": "spiritual_measurement_method",
  "B-32": "third_party_evaluation",
  "B-33": "fruit_self_score",
  "B-34": "ecfa_status",
  "B-35": "ecfa_lapsed",
  "B-36": "negative_press",
  "B-37": "ref_1_name",
  "B-38": "ref_2_name",
  "B-39": "ref_3_name",
};

/** Answers only the earlier form asked for. */
const EARLIER_ANSWERS = {
  crypto_policy: true,
  doctrinal_clarity_self_score: 5,
  funding_reduction_response: "E2E fixture: we would pause new cities.",
  strategic_clarity_self_score: 5,
  three_year_plan: "E2E fixture: four groups to twelve.",
};

const INQUIRY: Row = {
  audit_level: "Compiled/reviewed",
  board_approved_budget: true,
  board_size: 5,
  doctrinal_statement_url: "https://e2e.example.test/beliefs",
  gospel_clarity: "Faith alone in Christ alone",
  raw_data: {
    doctrinal_statement_public: true,
    risk_wording: "last-five-years-v1",
  },
  scripture_position: "Inerrant",
};

beforeEach(() => {
  db.errors = {};
  db.rows = {
    applications: { id: "app-fixture", status: "inquiry_approved" },
    inquiry_responses: INQUIRY,
    vetting_responses: null,
  };
  db.upserts = [];
});

async function save(values: Partial<VettingFormValues> = {}) {
  const result = await saveVettingDraft(
    { ...completeVettingAnswers, ...values } as VettingFormValues,
    "app-fixture",
  );

  return { result, row: db.upserts.at(-1) };
}

describe("a save never erases an earlier answer", () => {
  it("keeps answers this form no longer asks for", async () => {
    db.rows.vetting_responses = {
      exec_salary_benchmark: "At benchmark",
      raw_data: { ...EARLIER_ANSWERS, theory_of_change: "Replaced below." },
      submitted_at: null,
    };

    const { result, row } = await save();

    expect(result.error).toBeUndefined();
    expect(row?.raw_data).toMatchObject({
      ...EARLIER_ANSWERS,
      form_version: "2027-shorter-v1",
      theory_of_change: completeVettingAnswers.theory_of_change,
    });
    // Its own column: left out of the write, so the database keeps it.
    expect(row).not.toHaveProperty("exec_salary_benchmark");
  });

  it("does not turn an earlier ECFA No into an answer", async () => {
    db.rows.vetting_responses = {
      raw_data: { ecfa_member: false },
      submitted_at: null,
    };

    const { row } = await save({ ecfa_status: undefined });

    expect(row?.raw_data).toMatchObject({ ecfa_member: false });
    expect(row?.raw_data).not.toHaveProperty("ecfa_status");
  });

  it("saves nothing when the stored answers cannot be read", async () => {
    db.errors.vetting_responses = { message: "connection reset" };

    const { result } = await save();

    expect(result.error).toBe(
      "Your answers could not be saved. Please try again.",
    );
    expect(db.upserts).toHaveLength(0);
  });
});

describe("a form never opens empty over answers it could not read", () => {
  it.each([
    { form: "inquiry", load: loadInquiryDraft, table: "applications" },
    { form: "inquiry", load: loadInquiryDraft, table: "inquiry_responses" },
    { form: "inquiry", load: loadInquiryDraft, table: "organizations" },
    { form: "application", load: loadVettingDraft, table: "inquiry_responses" },
    { form: "application", load: loadVettingDraft, table: "vetting_responses" },
  ])("the $form fails when $table cannot be read", async ({ load, table }) => {
    db.errors[table] = { message: "connection reset" };

    await expect(load()).rejects.toThrow(/could not be read/);
  });
});

describe("the inquiry's explanation of a Yes", () => {
  const EXPLANATION = "E2E fixture: a zoning dispute, settled.";
  const saveAsNo = async (status: string) => {
    db.rows.applications = { id: "app-fixture", status };
    db.rows.inquiry_responses = {
      financial_investigation: false,
      legal_action: true,
      moral_failure: false,
      raw_data: {
        legal_action_details: EXPLANATION,
        risk_wording: "last-five-years-v1",
      },
    };
    const result = await saveInquiryDraft(
      {
        financial_investigation: false,
        legal_action: false,
        moral_failure: false,
      },
      "app-fixture",
    );

    expect(result.error).toBeUndefined();
    return db.upserts.at(-1)?.raw_data as Row;
  };

  it("stays on record once SAVE has received it", async () => {
    expect((await saveAsNo("more_info_requested")).legal_action_details).toBe(
      EXPLANATION,
    );
  });

  it("goes with the Yes while the inquiry is still a draft", async () => {
    expect((await saveAsNo("draft")).legal_action_details).toBeNull();
  });
});

describe("the five-year risk questions", () => {
  it("are required at Submit when the stored inquiry used the earlier wording, whatever the browser says", async () => {
    db.rows.inquiry_responses = {
      ...INQUIRY,
      financial_investigation: false,
      legal_action: false,
      moral_failure: false,
      raw_data: {},
    };

    const result = await submitVetting(
      { ...completeVettingAnswers, risk_reconfirmation_required: false },
      "app-fixture",
    );

    expect(result.error).toMatch(/legal action/i);
    expect(db.upserts).toHaveLength(0);
  });
});

describe("scoring is unchanged", () => {
  it("still asks all 35 scored questions, and none of the retired ones", () => {
    const asked = vettingStepFields.flat() as readonly string[];

    expect(
      Object.keys(SCORED_INQUIRY).length +
        Object.keys(SCORED_APPLICATION).length,
    ).toBe(35);
    for (const field of Object.values(SCORED_APPLICATION)) {
      expect(asked, field).toContain(field);
    }
    for (const field of Object.values(SCORED_INQUIRY)) {
      expect(Object.keys(inquiryFormSchema.shape), field).toContain(field);
    }
    for (const question of RETIRED_VETTING_QUESTIONS) {
      expect(asked).not.toContain(question);
    }
  });

  it.each([
    ["never a member", { ecfa_status: "never" }, { ecfa_member: false }],
    [
      "a current member",
      { ecfa_body: "E2E body", ecfa_lapsed: false, ecfa_status: "current" },
      { ecfa_body: "E2E body", ecfa_lapsed: false, ecfa_member: true },
    ],
    [
      "a former member",
      { ecfa_body: "E2E body", ecfa_lapsed: true, ecfa_status: "former" },
      { ecfa_body: "E2E body", ecfa_lapsed: true, ecfa_member: false },
    ],
  ] as const)(
    "gives the earlier and the shorter form the same score (%s)",
    async (_case, chosen, earlierEcfa) => {
      const { row } = await save(chosen);
      const saved = row?.raw_data as Row;
      const shared = Object.fromEntries(
        Object.entries(saved).filter(
          ([key]) => !key.startsWith("ecfa_") && key !== "form_version",
        ),
      );
      const earlier = {
        ...row,
        exec_salary_benchmark: "At benchmark",
        raw_data: { ...shared, ...EARLIER_ANSWERS, ...earlierEcfa },
      };

      const score = (vetting: Row) =>
        runScoringEngine({
          checks: [],
          inquiry: INQUIRY as never,
          vetting: vetting as never,
        });
      const now = score(row!);
      const before = score(earlier);

      expect(now.total_score).toBeGreaterThan(0);
      expect(now.max_score).toBe(before.max_score);
      expect(now.components).toEqual(before.components);
      expect(now.flags).toEqual(before.flags);
      expect(now.total_score).toBe(before.total_score);
    },
  );
});

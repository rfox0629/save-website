import { describe, expect, it } from "vitest";

import { vettingAnswersMatchingRetiredDefaults } from "@/lib/staff-vetting";
import type { Database } from "@/lib/supabase/types";
import {
  RETIRED_VETTING_DEFAULTS,
  VETTING_EXPLICIT_ANSWERS_MARKER,
  RETIRED_VETTING_QUESTIONS,
  validateVettingStep,
  vettingDefaultValues,
  vettingFormSchema,
  vettingStepFields,
} from "@/lib/vetting";
import { completeVettingAnswers } from "@/lib/vetting-answers.fixture";

type VettingRow = Database["public"]["Tables"]["vetting_responses"]["Row"];

/**
 * The Complete Application once pre-selected an answer to every personal,
 * doctrinal, governance, financial, risk and self-assessment question, so a
 * ministry could submit positions it never chose. Each is now a deliberate
 * selection, and answers saved under the old form are kept as they were.
 */
describe("Complete Application defaults", () => {
  it("pre-selects none of the answers the form used to choose", () => {
    for (const field of Object.keys(RETIRED_VETTING_DEFAULTS)) {
      const value =
        vettingDefaultValues[field as keyof typeof vettingDefaultValues];

      expect(
        value === undefined || value === "",
        `${field} starts as ${JSON.stringify(value)}`,
      ).toBe(true);
    }
  });

  it("refuses every step until its choices are made", () => {
    vettingStepFields.forEach((fields, step) => {
      const errors = validateVettingStep(step, vettingDefaultValues);
      const refused = new Set(errors.map((error) => error.field));

      for (const field of fields) {
        if (
          field in RETIRED_VETTING_DEFAULTS &&
          !["board_turnover_notes", "ecfa_lapsed"].includes(field)
        ) {
          expect(refused.has(field), `step ${step + 1}: ${field}`).toBe(true);
        }
      }
    });
  });

  it("asks in plain words, never in Zod's", () => {
    const errors = validateVettingStep(1, vettingDefaultValues);
    const message = (field: string) =>
      errors.find((error) => error.field === field)?.message;

    expect(message("leader_marital_status")).toBe("Select marital status.");
    expect(message("compensation_set_by_board")).toBe("Choose Yes or No.");
    expect(message("board_confrontation_willingness")).toBe(
      "Choose a rating from 1 to 5.",
    );
  });

  it("keeps a blank or null number unanswered rather than reading it as 0", () => {
    for (const blank of ["", null]) {
      const errors = validateVettingStep(3, {
        ...completeVettingAnswers,
        independent_board_count: blank as unknown as number,
      });

      expect(errors.map((error) => error.field)).toContain(
        "independent_board_count",
      );
    }

    expect(
      validateVettingStep(3, {
        ...completeVettingAnswers,
        independent_board_count: 0,
      }),
    ).toEqual([]);
  });

  it("asks whether membership lapsed only of current and former members", () => {
    const external = 6;
    const errors = (ecfa_status: "current" | "former" | "never") =>
      validateVettingStep(external, {
        ...completeVettingAnswers,
        ecfa_body: "Test accountability body",
        ecfa_lapsed: undefined,
        ecfa_status,
      }).map((error) => error.field);

    expect(errors("never")).toEqual([]);
    expect(errors("current")).toEqual(["ecfa_lapsed"]);
    expect(errors("former")).toEqual(["ecfa_lapsed"]);
  });

  it("no longer asks the questions the crosswalk retired", () => {
    const asked = vettingStepFields.flat() as readonly string[];

    for (const question of RETIRED_VETTING_QUESTIONS) {
      expect(asked).not.toContain(question);
    }
  });

  it("accepts a complete set of chosen answers", () => {
    expect(vettingFormSchema.safeParse(completeVettingAnswers).success).toBe(
      true,
    );
  });
});

describe("vettingAnswersMatchingRetiredDefaults", () => {
  function row(overrides: Partial<VettingRow>): VettingRow {
    return {
      annual_ed_review: true,
      board_confrontation_willingness: 4,
      board_meeting_frequency: "Monthly",
      compensation_set_by_board: true,
      conflict_of_interest_policy: true,
      decision_making_model: "Elder plurality",
      exec_salary_benchmark: "At benchmark",
      family_on_board: true,
      independent_board_count: 4,
      leader_accountability: "Yes informal",
      leader_marital_status: "Single",
      leadership_conflict_notes: "Test fixture: resolved through mediation.",
      overhead_expense_pct: 15,
      program_expense_pct: 85,
      raw_data: {},
      recent_deficit: true,
      reserve_fund_level: "3–6 months",
      restricted_funds_misused: true,
      restricted_funds_tracked: true,
      whistleblower_policy: true,
      ...overrides,
    } as VettingRow;
  }

  it("names each answer equal to the old pre-selection, in stored form", () => {
    const matches = vettingAnswersMatchingRetiredDefaults(
      row({
        leader_accountability: "Yes formal",
        leader_marital_status: "Married and stable",
        raw_data: { fruit_self_score: 3, negative_press: false },
        reserve_fund_level: "No reserve",
      }),
    );

    expect(matches).toEqual([
      "Marital status",
      "Accountability structure",
      "Reserve fund level",
      "Fruit self-score (self-reported context)",
      "Negative press",
    ]);
  });

  it("names nothing for one saved by the form that requires every answer", () => {
    expect(
      vettingAnswersMatchingRetiredDefaults(
        row({
          leader_marital_status: "Married and stable",
          raw_data: { answer_form: VETTING_EXPLICIT_ANSWERS_MARKER },
        }),
      ),
    ).toEqual([]);
  });

  it("names nothing when there is no Complete Application", () => {
    expect(vettingAnswersMatchingRetiredDefaults(null)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";

import {
  validateVettingStep,
  vettingFormSchema,
  vettingStepFields,
  type VettingFormValues,
} from "@/lib/vetting";
import { completeVettingAnswers } from "@/lib/vetting-answers.fixture";

/**
 * Each Complete Application step reports every problem it has, one message
 * per field, including the rules that join two answers ("if yes, explain").
 * Those rules used to run only at final Submit, so a step's Next accepted an
 * answer that Submit then refused with a single message.
 */

const LEADERSHIP = 0;
const DOCTRINE = 1;
const GOVERNANCE = 2;
const FINANCES = 3;
const EXTERNAL = 5;

function values(overrides: Partial<VettingFormValues> = {}) {
  return { ...completeVettingAnswers, ...overrides };
}

describe("validateVettingStep", () => {
  it("reports every problem on the step, in the order the step asks", () => {
    const errors = validateVettingStep(
      LEADERSHIP,
      values({
        leader_conversion_narrative: "",
        leadership_conflict_notes: "",
      }),
    );

    expect(errors).toEqual([
      {
        field: "leader_conversion_narrative",
        message: "Describe the lead leader's call to ministry.",
      },
      {
        field: "leadership_conflict_notes",
        message: "Describe the leadership conflict history.",
      },
    ]);
  });

  it("checks only the step's own fields", () => {
    const errors = validateVettingStep(
      GOVERNANCE,
      values({ leader_conversion_narrative: "" }),
    );

    expect(errors).toEqual([]);
  });

  it.each([
    [
      FINANCES,
      { overhead_expense_pct: 30, program_expense_pct: 80 },
      "overhead_expense_pct",
      "Program and overhead percentages must sum to 100 or less.",
    ],
    [
      DOCTRINE,
      { marriage_sexuality_public: true, marriage_sexuality_url: "" },
      "marriage_sexuality_url",
      "Enter a valid URL.",
    ],
    [
      GOVERNANCE,
      { family_on_board: true, family_on_board_relationship: " " },
      "family_on_board_relationship",
      "Describe the family relationship on the board.",
    ],
    [
      FINANCES,
      { deficit_explanation: "", recent_deficit: true },
      "deficit_explanation",
      "Explain the deficit.",
    ],
    [
      EXTERNAL,
      { negative_press: true, negative_press_notes: "" },
      "negative_press_notes",
      "Describe the negative press.",
    ],
    [
      EXTERNAL,
      { ecfa_body: "", ecfa_member: true },
      "ecfa_body",
      "Specify the accountability body.",
    ],
  ] as const)(
    "applies the rule joining two answers on step %i (%s)",
    (step, overrides, field, message) => {
      const errors = validateVettingStep(step, values(overrides));

      expect(errors).toContainEqual({ field, message });
    },
  );

  it.each([
    ["program_expense_pct", Number.NaN],
    ["program_expense_pct", 150],
    ["program_expense_pct", 12.5],
    ["overhead_expense_pct", -1],
  ] as const)(
    "explains a bad number in %s (%s) in plain words",
    (field, bad) => {
      const [error] = validateVettingStep(
        FINANCES,
        values({ [field]: bad } as Partial<VettingFormValues>),
      );

      expect(error?.field).toBe(field);
      expect(error?.message).toMatch(
        /whole-number percentage from 0 to 100\.$/,
      );
    },
  );

  it("gives every rating the same plain message", () => {
    const [error] = validateVettingStep(
      LEADERSHIP,
      values({
        board_confrontation_willingness: 9,
        leader_conversion_narrative: "A".repeat(40),
      }),
    );

    expect(error).toEqual({
      field: "board_confrontation_willingness",
      message: "Choose a rating from 1 to 5.",
    });
  });

  it("agrees with the full schema used at Submit", () => {
    const answers = values({
      leader_conversion_narrative: "",
      overhead_expense_pct: 60,
      program_expense_pct: 60,
    });
    const fromSteps = vettingStepFields.flatMap((_, step) =>
      validateVettingStep(step, answers),
    );
    const parsed = vettingFormSchema.safeParse(answers);
    const fromSchema = parsed.success
      ? []
      : parsed.error.issues.map((issue) => String(issue.path[0]));

    expect(new Set(fromSteps.map((error) => error.field))).toEqual(
      new Set(fromSchema),
    );
  });
});

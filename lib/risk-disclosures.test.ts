import { describe, expect, it } from "vitest";

import { buildRiskAnswersPayload } from "@/lib/ai/reviewer-summary-payload";
import {
  buildDisclosureFlags,
  hasEarlierRiskWording,
  RISK_HELP,
  RISK_QUESTIONS,
  RISK_WORDING_VERSION,
  riskWordingForSave,
} from "@/lib/risk-disclosures";

/**
 * Decision M-4: three risk questions about the last five years. A Yes needs an
 * explanation and raises a medium staff flag, never a deduction, and an answer
 * to the earlier wording is never read as an answer about five years.
 */

const NO = {
  financial_investigation: false,
  legal_action: false,
  moral_failure: false,
};
const FIVE_YEARS = { risk_wording: RISK_WORDING_VERSION };

const codes = (...args: Parameters<typeof buildDisclosureFlags>) =>
  buildDisclosureFlags(...args).map((flag) => flag.flag_code);

describe("the questions", () => {
  it("name the last five years and leave room for older unresolved matters", () => {
    for (const { question } of RISK_QUESTIONS) {
      expect(question).toMatch(/in the last five years\?$/);
    }
    expect(RISK_HELP).toMatch(/older is still unresolved/);
  });
});

describe("which wording an answer was given under", () => {
  it("records the five-year wording for a first answer", () => {
    expect(riskWordingForSave(null, NO)).toEqual(FIVE_YEARS);
    expect(riskWordingForSave({ raw_data: {} }, {})).toEqual({});
  });

  it("keeps an earlier answer apart until the ministry confirms it", () => {
    const stored = { ...NO, legal_action: true, raw_data: {} };

    expect(hasEarlierRiskWording(stored)).toBe(true);
    expect(riskWordingForSave(stored, NO)).toEqual({
      risk_answers_earlier_wording: { ...NO, legal_action: true },
    });
    expect(
      riskWordingForSave(stored, { ...NO, risk_answers_confirmed: true }),
    ).toEqual({
      ...FIVE_YEARS,
      risk_answers_earlier_wording: { ...NO, legal_action: true },
    });
  });

  it("copies the earlier answer aside once, never over the first copy", () => {
    const first = { ...NO, moral_failure: true };
    const stored = {
      ...NO,
      raw_data: { risk_answers_earlier_wording: first },
    };

    expect(riskWordingForSave(stored, NO).risk_answers_earlier_wording).toEqual(
      first,
    );
  });
});

describe("flags for staff", () => {
  it("raises nothing for three No answers", () => {
    expect(codes({ ...NO, raw_data: FIVE_YEARS }, {})).toEqual([]);
  });

  it("raises one medium flag for a Yes, without the explanation or a deduction", () => {
    const [flag, ...rest] = buildDisclosureFlags(
      {
        ...NO,
        legal_action: true,
        raw_data: {
          ...FIVE_YEARS,
          legal_action_details: "E2E fixture: private explanation.",
        },
      },
      {},
    );

    expect(rest).toEqual([]);
    expect(flag).toMatchObject({
      flag_code: "disclosed_legal_action",
      severity: "medium",
    });
    expect(JSON.stringify(flag)).not.toContain("private explanation");
    expect(flag?.description).toContain("No points are deducted");
  });

  it("says when a Yes answered the earlier wording, under a code of its own", () => {
    const earlier = { ...NO, legal_action: true, raw_data: {} };

    expect(codes(earlier, {})).toEqual([
      "disclosed_legal_action_earlier_wording",
    ]);
    // The five-year answers replace it, whichever way they go.
    expect(codes(earlier, { recent_legal_action: true })).toEqual([
      "disclosed_legal_action",
    ]);
    expect(codes(earlier, { recent_legal_action: false })).toEqual([]);
  });
});

describe("what the AI summary is told", () => {
  it("names the period each answer covers and never sends an explanation", () => {
    const inquiry = {
      ...NO,
      legal_action: true,
      raw_data: { legal_action_details: "E2E fixture: private explanation." },
    };
    const payload = buildRiskAnswersPayload(inquiry, {
      recent_legal_action: false,
      recent_legal_action_details: "E2E fixture: another private one.",
    });

    expect(payload).toMatchObject({
      inquiry_answers: { legal_action: true },
      inquiry_answers_cover: "no time period was named",
      last_five_years_answers: { legal_action: false },
    });
    expect(JSON.stringify(payload)).not.toContain("private");
    expect(
      buildRiskAnswersPayload({ ...inquiry, raw_data: FIVE_YEARS }, null),
    ).toMatchObject({ inquiry_answers_cover: "the last five years" });
  });
});

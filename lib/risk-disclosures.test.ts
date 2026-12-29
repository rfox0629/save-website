import { describe, expect, it } from "vitest";

import { buildRiskAnswersPayload } from "@/lib/ai/reviewer-summary-payload";
import {
  buildDisclosureFlags,
  earlierRiskAnswers,
  hasEarlierRiskWording,
  readRiskAnswer,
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

  it("lets the ministry take its confirmation back, and only then", () => {
    const earlier = { ...NO, legal_action: true };
    const confirmed = {
      ...NO,
      raw_data: { ...FIVE_YEARS, risk_answers_earlier_wording: earlier },
    };

    expect(
      riskWordingForSave(confirmed, { ...NO, risk_answers_confirmed: false }),
    ).toEqual({ risk_wording: null });
    // Later pages of the form do not show the box, so they send no answer.
    expect(riskWordingForSave(confirmed, NO)).toEqual(FIVE_YEARS);
    // A first answer was never given under the earlier wording.
    expect(
      riskWordingForSave(
        { ...NO, raw_data: FIVE_YEARS },
        { ...NO, risk_answers_confirmed: false },
      ),
    ).toEqual(FIVE_YEARS);
  });

  it("reads a changed answer as one about five years, and keeps the first", () => {
    const changed = {
      ...NO,
      raw_data: { risk_answers_earlier_wording: { ...NO, legal_action: true } },
    };

    expect(readRiskAnswer(changed, "legal_action")).toEqual({
      earlier: true,
      lastFiveYears: false,
    });
    // Untouched answers are still to the earlier question.
    expect(readRiskAnswer(changed, "moral_failure")).toEqual({
      earlier: false,
      lastFiveYears: null,
    });
    expect(earlierRiskAnswers(changed)).toEqual([
      "moral_failure",
      "financial_investigation",
    ]);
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
    expect(codes(earlier, { recent_legal_action: true })).toEqual([
      "disclosed_legal_action",
    ]);
  });

  it("still flags an earlier Yes once the ministry answers No for five years", () => {
    const first = { ...NO, legal_action: true };
    const changedInInquiry = {
      ...NO,
      raw_data: { risk_answers_earlier_wording: first },
    };
    const confirmedInInquiry = {
      ...NO,
      raw_data: { ...FIVE_YEARS, risk_answers_earlier_wording: first },
    };

    for (const flags of [
      buildDisclosureFlags(changedInInquiry, {}),
      buildDisclosureFlags(confirmedInInquiry, {}),
      buildDisclosureFlags(
        { ...first, raw_data: {} },
        { recent_legal_action: false },
      ),
    ]) {
      expect(flags).toHaveLength(1);
      expect(flags[0]).toMatchObject({
        flag_code: "disclosed_legal_action_earlier_wording",
        severity: "medium",
      });
      expect(flags[0]!.description).toContain(
        "since answered No for the last five years",
      );
    }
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
      application_answers_last_five_years: { legal_action: false },
      inquiry_answers_no_time_period_named: { legal_action: true },
    });
    expect(payload).not.toHaveProperty("inquiry_answers_last_five_years");
    expect(JSON.stringify(payload)).not.toContain("private");

    const fiveYears = buildRiskAnswersPayload(
      { ...inquiry, raw_data: FIVE_YEARS },
      null,
    );
    expect(fiveYears).toMatchObject({
      inquiry_answers_last_five_years: { legal_action: true },
    });
    expect(fiveYears).not.toHaveProperty(
      "inquiry_answers_no_time_period_named",
    );
  });
});

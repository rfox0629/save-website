import { createFlag, type EngineRiskFlag } from "@/lib/scoring/types";

/**
 * The three risk questions (founder decision M-4).
 *
 * Each asks about the last five years. A Yes needs an explanation and raises a
 * medium flag for staff; it deducts no points and disqualifies no one. They
 * used to give no period at all, so an answer saved under that wording is not
 * an answer to this one: it is kept exactly as given, labelled, and the
 * ministry answers again. Nothing here ever converts one into the other.
 */

export const RISK_QUESTIONS = [
  {
    detailsField: "legal_action_details",
    field: "legal_action",
    label: "Legal action",
    missing: "Answer the legal action question.",
    question:
      "Has your ministry or its leadership been involved in any legal action in the last five years?",
  },
  {
    detailsField: "moral_failure_details",
    field: "moral_failure",
    label: "Moral failure",
    missing: "Answer the moral failure question.",
    question:
      "Has there been a moral failure among your ministry's leadership in the last five years?",
  },
  {
    detailsField: "financial_investigation_details",
    field: "financial_investigation",
    label: "Financial investigation",
    missing: "Answer the financial investigation question.",
    question:
      "Has your ministry or its leadership been under a financial investigation in the last five years?",
  },
] as const;

export type RiskField = (typeof RISK_QUESTIONS)[number]["field"];

export const RISK_DETAILS_LABEL =
  "Please explain: what happened, when, and where it stands now.";
export const RISK_DETAILS_MISSING =
  "Explain your Yes answer: what happened, when, and where it stands now.";
export const RISK_DETAILS_MAX_LENGTH = 1000;
export const RISK_DETAILS_TOO_LONG = `Keep this under ${RISK_DETAILS_MAX_LENGTH} characters.`;
export const RISK_HELP =
  "Answer Yes as well if something older is still unresolved. A Yes does not by itself disqualify your ministry, and it does not lower its score. SAVE staff read your explanation and may ask you about it.";

/** Shown beside an answer given before the questions named a period. */
export const RISK_EARLIER_WORDING =
  "(answered before this question named a time period)";

/** Marks answers given to the five-year wording. */
export const RISK_WORDING_VERSION = "last-five-years-v1";

type RiskAnswers = Partial<Record<RiskField, boolean | null>>;
type RawData = Record<string, unknown>;
type StoredInquiry = RiskAnswers & { raw_data?: unknown };

export function toRawRecord(raw: unknown): RawData {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as RawData)
    : {};
}

export function hasFiveYearWording(raw: unknown) {
  return toRawRecord(raw).risk_wording === RISK_WORDING_VERSION;
}

export function hasAnyRiskAnswer(answers: RiskAnswers | null | undefined) {
  return RISK_QUESTIONS.some(
    ({ field }) => typeof answers?.[field] === "boolean",
  );
}

/** True when the stored answers were given before the five-year wording. */
export function hasEarlierRiskWording(
  stored: StoredInquiry | null | undefined,
) {
  return (
    Boolean(stored) &&
    hasAnyRiskAnswer(stored) &&
    !hasFiveYearWording(stored?.raw_data)
  );
}

/**
 * What an inquiry save records about the wording its risk answers were given
 * under. Decided from the stored row, never from the browser alone:
 *
 * - answers already on the five-year wording stay so;
 * - a first answer is, by definition, to the wording now shown;
 * - an answer saved under the earlier wording is copied aside once, as it was,
 *   and counts for five years only after the ministry confirms it.
 */
export function riskWordingForSave(
  stored: StoredInquiry | null | undefined,
  values: RiskAnswers & { risk_answers_confirmed?: boolean },
): RawData {
  const raw = toRawRecord(stored?.raw_data);

  if (hasFiveYearWording(raw)) {
    return { risk_wording: RISK_WORDING_VERSION };
  }

  if (!hasAnyRiskAnswer(stored)) {
    return hasAnyRiskAnswer(values)
      ? { risk_wording: RISK_WORDING_VERSION }
      : {};
  }

  return {
    risk_answers_earlier_wording:
      raw.risk_answers_earlier_wording ??
      Object.fromEntries(
        RISK_QUESTIONS.map(({ field }) => [field, stored?.[field] ?? null]),
      ),
    ...(values.risk_answers_confirmed === true
      ? { risk_wording: RISK_WORDING_VERSION }
      : {}),
  };
}

/**
 * Problems with a set of five-year risk answers: a Yes without an explanation,
 * or (when `required`) no answer. `prefix` is the Complete Application's
 * `recent_`, where the same questions are asked again when needed.
 */
export function riskAnswerIssues(
  values: Record<string, unknown>,
  { prefix = "", required }: { prefix?: string; required: boolean },
) {
  const issues: { field: string; message: string }[] = [];

  for (const { detailsField, field, missing } of RISK_QUESTIONS) {
    const answer = values[`${prefix}${field}`];
    const details = values[`${prefix}${detailsField}`];

    if (typeof answer !== "boolean") {
      if (required) {
        issues.push({ field: `${prefix}${field}`, message: missing });
      }
      continue;
    }

    if (!answer) continue;

    const text = typeof details === "string" ? details.trim() : "";

    if (text.length < 10) {
      issues.push({
        field: `${prefix}${detailsField}`,
        message: RISK_DETAILS_MISSING,
      });
    } else if (text.length > RISK_DETAILS_MAX_LENGTH) {
      issues.push({
        field: `${prefix}${detailsField}`,
        message: RISK_DETAILS_TOO_LONG,
      });
    }
  }

  return issues;
}

/**
 * The medium flags a ministry's own Yes answers raise. A five-year answer in
 * the Complete Application replaces an earlier-wording answer; until it is
 * given, an earlier Yes is flagged and says which wording it answered. The two
 * have codes of their own, so settling the earlier one never hides a later
 * five-year Yes. A flag points staff to the explanation, never repeats it.
 */
export function buildDisclosureFlags(
  inquiry: StoredInquiry | null | undefined,
  vettingRaw: unknown,
): EngineRiskFlag[] {
  const vetting = toRawRecord(vettingRaw);
  const fiveYear = hasFiveYearWording(inquiry?.raw_data);

  return RISK_QUESTIONS.flatMap(({ field, label }) => {
    const recent = vetting[`recent_${field}`];

    if (recent === true || (fiveYear && inquiry?.[field] === true)) {
      return [
        createFlag(
          "medium",
          "disclosure",
          `disclosed_${field}`,
          `${label} in the last five years was disclosed by the ministry. Read its explanation and record your follow-up. No points are deducted.`,
        ),
      ];
    }

    if (typeof recent !== "boolean" && !fiveYear && inquiry?.[field] === true) {
      return [
        createFlag(
          "medium",
          "disclosure",
          `disclosed_${field}_earlier_wording`,
          `${label} was disclosed by the ministry under earlier wording that gave no time period. Confirm when it happened. No points are deducted.`,
        ),
      ];
    }

    return [];
  });
}

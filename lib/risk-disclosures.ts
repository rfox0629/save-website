import { createFlag, type EngineRiskFlag } from "@/lib/scoring/types";

/**
 * The three risk questions (founder decision M-4).
 *
 * Each asks about the last five years. A Yes needs an explanation and raises a
 * medium flag for staff; it deducts no points and disqualifies no one. They
 * used to give no period at all, so an answer saved under that wording is not
 * an answer to this one: it is kept exactly as given, labelled, and the
 * ministry answers again. Nothing here ever converts one into the other, and
 * an earlier Yes is flagged for staff whatever the ministry answers later.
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

function hasFiveYearWording(raw: unknown) {
  return toRawRecord(raw).risk_wording === RISK_WORDING_VERSION;
}

function hasAnyRiskAnswer(answers: RiskAnswers | null | undefined) {
  return RISK_QUESTIONS.some(
    ({ field }) => typeof answers?.[field] === "boolean",
  );
}

/**
 * One stored answer, split by the question it was given to. `null` means there
 * is no answer of that kind.
 */
export type RiskAnswer = {
  /** Given before the question named a time period. */
  earlier: boolean | null;
  lastFiveYears: boolean | null;
};

/**
 * Reads one of the inquiry's risk answers. An earlier answer counts for the
 * last five years only once the ministry confirms it. One the ministry changed
 * was changed on the form that asks about five years, so the new answer is an
 * answer to that question, and the first one stays on record beside it.
 */
export function readRiskAnswer(
  inquiry: StoredInquiry | null | undefined,
  field: RiskField,
): RiskAnswer {
  const raw = toRawRecord(inquiry?.raw_data);
  const current = inquiry?.[field] ?? null;
  const confirmed = hasFiveYearWording(raw);

  if (!confirmed && !raw.risk_answers_earlier_wording) {
    return { earlier: current, lastFiveYears: null };
  }

  const first = toRawRecord(raw.risk_answers_earlier_wording)[field];
  const earlier = typeof first === "boolean" ? first : null;

  return {
    earlier,
    lastFiveYears: confirmed || current !== earlier ? current : null,
  };
}

/** The questions answered only before they named a time period. */
export function earlierRiskAnswers(
  stored: StoredInquiry | null | undefined,
): RiskField[] {
  return RISK_QUESTIONS.map(({ field }) => field).filter((field) => {
    const { earlier, lastFiveYears } = readRiskAnswer(stored, field);

    return earlier !== null && lastFiveYears === null;
  });
}

/** True when a stored answer still has to be confirmed for five years. */
export function hasEarlierRiskWording(
  stored: StoredInquiry | null | undefined,
) {
  return earlierRiskAnswers(stored).length > 0;
}

/**
 * What an inquiry save records about the wording its risk answers were given
 * under. Decided from the stored row, never from the browser alone:
 *
 * - a first answer is, by definition, to the wording now shown;
 * - an answer saved under the earlier wording is copied aside once, as it was,
 *   and the ministry may confirm that its answers are right for five years;
 * - that confirmation stands until the ministry takes it back.
 */
export function riskWordingForSave(
  stored: StoredInquiry | null | undefined,
  values: RiskAnswers & { risk_answers_confirmed?: boolean },
): RawData {
  const raw = toRawRecord(stored?.raw_data);
  const confirmed = values.risk_answers_confirmed;

  if (hasFiveYearWording(raw)) {
    return confirmed === false && raw.risk_answers_earlier_wording
      ? { risk_wording: null }
      : { risk_wording: RISK_WORDING_VERSION };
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
    ...(confirmed === true ? { risk_wording: RISK_WORDING_VERSION } : {}),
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
 * The medium flags a ministry's own Yes answers raise: one per question. A
 * five-year Yes comes first. Otherwise a Yes to the earlier wording is flagged,
 * even when the ministry has since answered No for five years, because what it
 * disclosed may be older and still unresolved. The two have codes of their
 * own, so settling the earlier one never hides a later five-year Yes. A flag
 * points staff to the explanation, never repeats it.
 */
export function buildDisclosureFlags(
  inquiry: StoredInquiry | null | undefined,
  vettingRaw: unknown,
): EngineRiskFlag[] {
  const vetting = toRawRecord(vettingRaw);

  return RISK_QUESTIONS.flatMap(({ field, label }) => {
    const recent = vetting[`recent_${field}`];
    const { earlier, lastFiveYears } = readRiskAnswer(inquiry, field);

    if (recent === true || lastFiveYears === true) {
      return [
        createFlag(
          "medium",
          "disclosure",
          `disclosed_${field}`,
          `${label} in the last five years was disclosed by the ministry. Read its explanation and record your follow-up. No points are deducted.`,
        ),
      ];
    }

    if (earlier === true) {
      const followUp =
        recent === false || lastFiveYears === false
          ? "It has since answered No for the last five years. Confirm when it happened and whether it is resolved."
          : "Confirm when it happened.";

      return [
        createFlag(
          "medium",
          "disclosure",
          `disclosed_${field}_earlier_wording`,
          `${label} was disclosed by the ministry under earlier wording that gave no time period. ${followUp} No points are deducted.`,
        ),
      ];
    }

    return [];
  });
}

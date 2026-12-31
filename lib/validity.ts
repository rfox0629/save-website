/**
 * How long an assessment stands (founder decision M-5): twelve months from
 * SAVE's decision, then ninety days in which it is due for review, then it is
 * out of date and donors no longer see it until the ministry is reassessed.
 *
 * It is worked out from the decision date whenever it is read, so there is
 * nothing to schedule and nothing to forget. The database applies the same
 * rule and decides what donors can read (app_private.assessment_validity);
 * this shows staff, ministries and previews the same dates.
 */

export const REVIEW_WINDOW_DAYS = 90;

export type ValidityStatus = "current" | "expired" | "review_due";

/** What a donor is told: a Brief that is out of date is never shown. */
export type BriefValidity = {
  /** A calendar day, "2027-01-10": the day SAVE recorded its decision. */
  assessedOn: string;
  nextReviewOn: string;
  status: Exclude<ValidityStatus, "expired">;
};

export type AssessmentValidity = {
  assessedOn: string;
  nextReviewOn: string;
  status: ValidityStatus;
  /** The first day donors no longer see it. */
  withdrawnOn: string;
};

export const VALIDITY_LABEL: Record<ValidityStatus, string> = {
  current: "Current",
  expired: "Out of date",
  review_due: "Review due",
};

const DAY_MS = 86_400_000;

function toDay(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}

/** Null without a decision. Days are UTC days, as in the database. */
export function getAssessmentValidity(
  decisionDate: string | null | undefined,
  now: Date = new Date(),
): AssessmentValidity | null {
  const decided = new Date(decisionDate ?? "");

  if (Number.isNaN(decided.getTime())) {
    return null;
  }

  const month = decided.getUTCMonth();
  const year = decided.getUTCFullYear() + 1;
  // A decision on February 29 is reviewed on February 28.
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const nextReview = Date.UTC(
    year,
    month,
    Math.min(decided.getUTCDate(), lastDay),
  );
  const withdrawn = nextReview + REVIEW_WINDOW_DAYS * DAY_MS;

  return {
    assessedOn: toDay(decided.getTime()),
    nextReviewOn: toDay(nextReview),
    status:
      now.getTime() < nextReview
        ? "current"
        : now.getTime() < withdrawn
          ? "review_due"
          : "expired",
    withdrawnOn: toDay(withdrawn),
  };
}

/**
 * The validity of an application's decision. None while the assessment is open
 * again: SAVE is not standing by the earlier decision until it is reassessed.
 */
export function getStandingValidity(application: {
  decision_date: string | null;
  evidence_reopened_at: string | null;
}) {
  return application.evidence_reopened_at
    ? null
    : getAssessmentValidity(application.decision_date);
}

/** The same, for showing a Brief: null when donors would not see it. */
export function toBriefValidity(
  validity: AssessmentValidity | null,
): BriefValidity | null {
  return validity && validity.status !== "expired"
    ? {
        assessedOn: validity.assessedOn,
        nextReviewOn: validity.nextReviewOn,
        status: validity.status,
      }
    : null;
}

/** "January 10, 2027". */
export function formatDay(day: string) {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    year: "numeric",
  }).format(new Date(`${day}T00:00:00Z`));
}

/**
 * SAVE's formal assessment decision.
 *
 * `approved` means SAVE completed the assessment and stands behind the Brief,
 * at whichever level it gives: a ministry can complete its assessment and be
 * Not Recommended, and donors read why. `declined` means SAVE does not complete
 * the assessment: there is no result, no Brief is published, and the reasons go
 * to the ministry alone.
 *
 * The first is one administrator's act on an independently approved Brief. The
 * second takes two people and no Brief (lib/decline.ts).
 *
 * Only two values, and neither can be produced by a calculation. The score
 * measures what a rubric can measure; the brief carries a reviewer's proposed
 * recommendation. A decision is SAVE putting its name to a judgement, so it has
 * to be made by a person and recorded explicitly.
 */

export type SaveDecision = "approved" | "declined";

export const SAVE_DECISION_LABEL: Record<SaveDecision, string> = {
  approved: "Assessment completed",
  declined: "Application declined",
};

/** What the formal decision records. Declining is not one person's to record. */
export function assertCompletedAssessment(value: unknown): "approved" {
  if (value === "declined") {
    throw new Error(
      "Declining an application takes two people: propose it, with reasons, and a different reviewer approves it.",
    );
  }

  if (value !== "approved") {
    throw new Error("This records a completed assessment, and nothing else.");
  }

  return value;
}

/**
 * A message staff send from their own mailbox. It says only that there is
 * something to read: email is not private, so the outcome and the reasons stay
 * in the ministry's portal.
 */
export function toDecisionNoticeEmail(addresses: string[]) {
  const query = [
    `subject=${encodeURIComponent("SAVE has an update on your application")}`,
    `body=${encodeURIComponent(
      "SAVE has recorded a decision on your application. Please sign in to your ministry portal at https://www.savestandard.org/portal to read it. It is private to your ministry.",
    )}`,
  ].join("&");

  return `mailto:${addresses.map(encodeURIComponent).join(",")}?${query}`;
}

/**
 * The "Diligence on record" panel of a SAVE Brief, built from the record.
 *
 * Each line is ticked only when the activity it names is on record for the
 * application. The panel used to be fixed text with every line ticked whatever
 * had happened, which a donor would read as SAVE vouching for work that may
 * not have been done.
 *
 * The approval and the formal decision are not listed: they cannot be part of
 * what the second reviewer approves (approving would change the document being
 * approved), and every Brief a donor can read has both.
 *
 * This module is pure: the server reads the facts (counts, not rows) and this
 * decides what each line says.
 */

/** What the server read from the application's records. */
export type BriefDiligenceFacts = {
  applicationStatus: string | null;
  /** Whether a staff approval of the inquiry is in its event history. */
  inquiryApprovalRecorded: boolean;
  completeApplicationReceived: boolean;
  scoreCount: number;
  unresolvedRiskFlagCount: number;
  documentCount: number;
  unreviewedDocumentCount: number;
  externalCheckCount: number;
  reviewerNoteCount: number;
};

export type BriefDiligenceItem = {
  done: boolean;
  label: string;
};

/**
 * Statuses an application only reaches after staff approve its inquiry.
 * `inquiry_approved` is the required gateway into assessment, so every later
 * stage implies it, including records created before the event history existed.
 */
const STATUSES_AFTER_INQUIRY_APPROVAL = new Set([
  "inquiry_approved",
  "vetting_submitted",
  "under_review",
  "hard_stop",
  "approved",
  "declined",
]);

export function buildBriefDiligence(
  facts: BriefDiligenceFacts,
): BriefDiligenceItem[] {
  const inquiryApproved =
    facts.inquiryApprovalRecorded ||
    (facts.applicationStatus !== null &&
      STATUSES_AFTER_INQUIRY_APPROVAL.has(facts.applicationStatus));
  const scored = facts.scoreCount > 0;

  return [
    { done: inquiryApproved, label: "Inquiry reviewed and approved" },
    {
      done: facts.completeApplicationReceived,
      label: "Complete Application received",
    },
    { done: scored, label: "Score generated" },
    {
      // The scoring engine raises flags; staff resolve each one with a note.
      done: scored && facts.unresolvedRiskFlagCount === 0,
      label: "Risk flags reviewed",
    },
    {
      done: facts.documentCount > 0 && facts.unreviewedDocumentCount === 0,
      label: "Documents reviewed",
    },
    { done: facts.externalCheckCount > 0, label: "External checks run" },
    { done: facts.reviewerNoteCount > 0, label: "Reviewer notes recorded" },
  ];
}

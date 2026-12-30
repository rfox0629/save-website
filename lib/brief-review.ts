import type { RecommendationLevel } from "@/lib/brief-shared";

/**
 * Pure helpers for the second reviewer's screen and the routes behind it. The
 * rules themselves (who may approve, what an approval, a decision and a
 * publication need) are enforced in the database, in one transaction with the
 * change: supabase/migrations/20261230130000_atomic_assessment_changes.sql.
 */

/**
 * What an approval rests on besides the Brief itself, as the database reads it
 * (`brief_approval_basis`). The reviewer is shown it and sends it back; if any
 * of it has changed since, nothing is approved. It is kept with the approval.
 */
export type BriefApprovalBasis = {
  /** The ids of the documents on file. */
  documents: string[];
  hard_stop: boolean;
  in_person_engagements: number;
  in_person_exception: string | null;
  indicated_level: RecommendationLevel | null;
  score: number | null;
  score_id: string | null;
  voice_alignment_confirmed_at: string | null;
  /** False when nothing is confirmed, or a newer synthesis replaced it. */
  voice_alignment_current: boolean;
  voice_alignment_status: string | null;
};

/** A reviewer's change to the score the Brief rests on (decision M-2). */
export type ScoreOverride = {
  at: string;
  by: string;
  category: string;
  from: number | null;
  id: string;
  reason: string | null;
  to: number | null;
};

/**
 * The approval a person was looking at when they decided or published: its
 * exact moment, as the page was given it. The database acts only on that one,
 * so a Brief approved again meanwhile is read again first. Anything else in
 * the request counts as no approval, which the database refuses.
 */
export function toShownApproval(value: unknown) {
  return typeof value === "string" &&
    /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(value) &&
    !Number.isNaN(Date.parse(value))
    ? value
    : null;
}

export const BRIEF_CHANGED_MESSAGE =
  "The Brief changed while you were reviewing it. Reload and review it again.";

export const CONCERNS_NOT_CONFIRMED_MESSAGE =
  "Confirm that each potential concern is addressed in Areas for donor awareness before approving.";

/**
 * The staff message when an approval is withdrawn (decision F-7). The
 * approved version stays in the Brief's history.
 */
export function formatWithdrawalMessage(when: Date | string, reason: string) {
  const date = new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    year: "numeric",
  }).format(typeof when === "string" ? new Date(when) : when);
  const cleaned = reason.trim().replace(/[.\s]+$/, "");

  return `Approval withdrawn on ${date}: ${cleaned}. The Brief is no longer published. The approved version is kept in the history.`;
}

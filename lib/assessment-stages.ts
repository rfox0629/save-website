import { getAssessmentValidity } from "@/lib/validity";

/**
 * The five stages of a SAVE assessment (founder decision M-9, December 11,
 * 2026). This is the only definition: public pages, the ministry portal, the
 * staff workspace and the previews all read it.
 *
 * The stages are a way of describing the existing workflow, not a second
 * lifecycle. `getAssessmentStage` derives the stage from the application's
 * status and the facts already recorded about it (Voice Alignment and the
 * Brief); it stores nothing and adds no status.
 *
 * How the twelve workflow steps fall into the stages:
 *   1 Initial Inquiry:                registration, inquiry, staff approval
 *   2 Complete Application:           the application and its documents
 *   3 Voice Alignment:                confidential internal and external responses
 *   4 Assessment & Due Diligence:     external checks and scoring, time with
 *                                     leadership, findings and roadmap
 *   5 Independent Approval & Brief:   Brief drafted, second-reviewer approval,
 *                                     formal decision, publication
 * Ongoing accountability follows publication.
 */

export const ASSESSMENT_STAGES = [
  {
    id: "inquiry",
    number: 1,
    name: "Initial Inquiry",
    summary:
      "The ministry introduces itself. SAVE reviews the inquiry and decides whether to invite a full assessment.",
  },
  {
    id: "application",
    number: 2,
    name: "Complete Application",
    summary:
      "The ministry completes the application and provides supporting documents.",
  },
  {
    id: "voice_alignment",
    number: 3,
    name: "Voice Alignment",
    summary:
      "Staff, board members and partners respond confidentially, so SAVE hears more than the leader's account.",
  },
  {
    id: "assessment",
    number: 4,
    name: "Assessment & Due Diligence",
    summary:
      "SAVE reviewers examine the evidence, run external checks, apply the scoring framework and spend time with leadership.",
  },
  {
    id: "approval",
    number: 5,
    name: "Independent Approval & SAVE Brief",
    summary:
      "One reviewer writes the SAVE Brief and a second, independent reviewer must approve it before any decision or publication.",
  },
] as const;

export type AssessmentStage = (typeof ASSESSMENT_STAGES)[number];
export type AssessmentStageId = AssessmentStage["id"];

export const ONGOING_ACCOUNTABILITY = {
  name: "Ongoing accountability",
  summary:
    "A SAVE Brief is valid for twelve months from SAVE's decision. SAVE reviews it when it falls due, or sooner if material concerns arise.",
} as const;

export type VoiceAlignmentProgress = "not_started" | "in_progress" | "complete";
export type BriefProgress = "none" | "draft" | "approved" | "published";

export type AssessmentStageInput = {
  status: string | null | undefined;
  voiceAlignment?: VoiceAlignmentProgress;
  brief?: BriefProgress;
};

export type AssessmentStagePosition = {
  /** The stage in progress, or null once the assessment has concluded. */
  current: AssessmentStageId | null;
  /** Stages already finished, in order. */
  completed: AssessmentStageId[];
  /** True once an approved Brief is published and ongoing accountability applies. */
  ongoing: boolean;
  /** True when SAVE stopped the assessment before its end: it declined. */
  stopped: boolean;
};

const STAGE_IDS = ASSESSMENT_STAGES.map((stage) => stage.id);

function upTo(id: AssessmentStageId | null): AssessmentStagePosition {
  const index = id === null ? STAGE_IDS.length : STAGE_IDS.indexOf(id);
  return {
    completed: STAGE_IDS.slice(0, index),
    current: id,
    ongoing: false,
    stopped: false,
  };
}

/**
 * How far a Brief has come, from the row's own approval and publication. One
 * whose assessment is out of date is not published any more (M-5).
 */
export function getBriefProgress(
  brief: { approved_by: string | null; published: boolean | null } | null,
  decisionDate: string | null,
): BriefProgress {
  if (!brief) return "none";
  if (!brief.approved_by) return "draft";
  return brief.published &&
    getAssessmentValidity(decisionDate)?.status !== "expired"
    ? "published"
    : "approved";
}

/**
 * Voice Alignment is complete once a reviewer has compared the responses and
 * confirmed what they show (P-2); the AI's suggestion alone completes nothing.
 * A comparison that found too little to go on is not complete.
 */
export function getVoiceAlignmentProgress(
  confirmedStatus: string | null | undefined,
): VoiceAlignmentProgress {
  if (!confirmedStatus) return "not_started";
  return confirmedStatus === "insufficient_data" ? "in_progress" : "complete";
}

/**
 * Where an application stands. Statuses are the existing
 * `applications.status` values; anything unrecognised is treated as the start
 * of the process rather than guessed at. Voice Alignment is never listed as
 * completed when it did not happen, even if a Brief went ahead without it.
 */
export function getAssessmentStage(
  input: AssessmentStageInput,
): AssessmentStagePosition {
  const position = locate(input);
  return input.voiceAlignment === "complete"
    ? position
    : {
        ...position,
        completed: position.completed.filter((id) => id !== "voice_alignment"),
      };
}

function locate({
  brief = "none",
  status,
  voiceAlignment = "not_started",
}: AssessmentStageInput): AssessmentStagePosition {
  switch (status) {
    case "inquiry_rejected":
      return { ...upTo("inquiry"), stopped: true };

    case "inquiry_approved":
      return upTo("application");

    case "vetting_submitted":
    case "under_review":
    case "hard_stop":
      if (brief === "approved" || brief === "published") {
        return upTo("approval");
      }
      if (voiceAlignment !== "complete") {
        return upTo("voice_alignment");
      }
      return upTo(brief === "draft" ? "approval" : "assessment");

    // Declined: there is no result, so the stages not reached stay open.
    case "declined":
      return {
        ...locate({ brief, status: "under_review", voiceAlignment }),
        stopped: true,
      };

    case "approved":
    case "decided":
      return brief === "published"
        ? { ...upTo(null), ongoing: true }
        : upTo(status === "approved" ? "approval" : null);

    default:
      return upTo("inquiry");
  }
}

export function getStage(id: AssessmentStageId): AssessmentStage {
  return ASSESSMENT_STAGES.find((stage) => stage.id === id)!;
}

/** "Stage 3 of 5: Voice Alignment". */
export function describeStage(id: AssessmentStageId) {
  const stage = getStage(id);
  return `Stage ${stage.number} of ${ASSESSMENT_STAGES.length}: ${stage.name}`;
}

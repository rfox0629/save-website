import { describe, expect, it } from "vitest";

import {
  ASSESSMENT_STAGES,
  describeStage,
  getAssessmentStage,
  getBriefProgress,
  getVoiceAlignmentProgress,
} from "@/lib/assessment-stages";

describe("the five stages (M-9)", () => {
  it("are the approved five, in order", () => {
    expect(ASSESSMENT_STAGES.map((stage) => stage.name)).toEqual([
      "Initial Inquiry",
      "Complete Application",
      "Voice Alignment",
      "Assessment & Due Diligence",
      "Independent Approval & SAVE Brief",
    ]);
    expect(describeStage("voice_alignment")).toBe(
      "Stage 3 of 5: Voice Alignment",
    );
  });

  it.each([
    [{ status: "draft" }, "inquiry", 0],
    [{ status: "inquiry_submitted" }, "inquiry", 0],
    [{ status: "more_info_requested" }, "inquiry", 0],
    [{ status: "inquiry_approved" }, "application", 1],
    [{ status: "vetting_submitted" }, "voice_alignment", 2],
    [
      { status: "under_review", voiceAlignment: "in_progress" as const },
      "voice_alignment",
      2,
    ],
    [
      { status: "under_review", voiceAlignment: "complete" as const },
      "assessment",
      3,
    ],
    [
      {
        status: "under_review",
        voiceAlignment: "complete" as const,
        brief: "draft" as const,
      },
      "approval",
      4,
    ],
    [
      {
        status: "approved",
        brief: "approved" as const,
        voiceAlignment: "complete" as const,
      },
      "approval",
      4,
    ],
  ])("%o is at %s", (input, current, completedCount) => {
    const position = getAssessmentStage(input);
    expect(position.current).toBe(current);
    expect(position.completed).toHaveLength(completedCount);
    expect(position.ongoing).toBe(false);
  });

  it("moves to ongoing accountability only once a Brief is published", () => {
    expect(
      getAssessmentStage({
        brief: "published",
        status: "approved",
        voiceAlignment: "complete",
      }),
    ).toEqual({
      completed: ASSESSMENT_STAGES.map((stage) => stage.id),
      current: null,
      ongoing: true,
      stopped: false,
    });
  });

  it("marks an inquiry SAVE did not advance as stopped, not as an assessment result", () => {
    const position = getAssessmentStage({ status: "inquiry_rejected" });
    expect(position.current).toBe("inquiry");
    expect(position.stopped).toBe(true);
    expect(position.completed).toEqual([]);
  });

  it("leaves the stages a declined application never reached open", () => {
    expect(
      getAssessmentStage({ status: "declined", voiceAlignment: "complete" }),
    ).toEqual({
      completed: ["inquiry", "application", "voice_alignment"],
      current: "assessment",
      ongoing: false,
      stopped: true,
    });
  });

  it("never lists Voice Alignment as completed when it did not happen", () => {
    expect(
      getAssessmentStage({ brief: "draft", status: "under_review" }).current,
    ).toBe("voice_alignment");

    for (const input of [
      { brief: "approved" as const, status: "under_review" },
      { brief: "published" as const, status: "approved" },
      { status: "declined" },
    ]) {
      expect(getAssessmentStage(input).completed).not.toContain(
        "voice_alignment",
      );
    }
    expect(getVoiceAlignmentProgress("insufficient_data")).toBe("in_progress");
    expect(getVoiceAlignmentProgress("misaligned")).toBe("complete");
  });

  it("counts a Brief as published only while it is approved", () => {
    expect(getBriefProgress(null, null)).toBe("none");
    expect(getBriefProgress({ approved_by: null, published: true }, null)).toBe(
      "draft",
    );
    expect(getBriefProgress({ approved_by: "u", published: false }, null)).toBe(
      "approved",
    );

    const published = { approved_by: "u", published: true };
    const daysAgo = (days: number) =>
      new Date(Date.now() - days * 86_400_000).toISOString();
    expect(getBriefProgress(published, daysAgo(400))).toBe("published");
    // Twelve months and ninety days after the decision donors stop seeing it.
    expect(getBriefProgress(published, daysAgo(460))).toBe("approved");
  });

  it("treats a missing or unknown status as the start", () => {
    expect(getAssessmentStage({ status: null }).current).toBe("inquiry");
    expect(getAssessmentStage({ status: "something_new" }).current).toBe(
      "inquiry",
    );
  });
});

import { describe, expect, it } from "vitest";

import {
  buildBriefDiligence,
  type BriefDiligenceFacts,
} from "@/lib/brief-diligence";

const nothingOnRecord: BriefDiligenceFacts = {
  applicationStatus: "inquiry_submitted",
  briefApproved: false,
  completeApplicationSubmittedAt: null,
  decisionRecorded: false,
  documentCount: 0,
  externalCheckCount: 0,
  inquiryApprovalRecorded: false,
  reviewerNoteCount: 0,
  scoreCount: 0,
  unresolvedRiskFlagCount: 0,
  unreviewedDocumentCount: 0,
};

const everythingOnRecord: BriefDiligenceFacts = {
  applicationStatus: "approved",
  briefApproved: true,
  completeApplicationSubmittedAt: "2026-11-02T15:00:00.000Z",
  decisionRecorded: true,
  documentCount: 6,
  externalCheckCount: 4,
  inquiryApprovalRecorded: true,
  reviewerNoteCount: 3,
  scoreCount: 1,
  unresolvedRiskFlagCount: 0,
  unreviewedDocumentCount: 0,
};

function doneLabels(facts: BriefDiligenceFacts) {
  return buildBriefDiligence(facts)
    .filter((item) => item.done)
    .map((item) => item.label);
}

describe("buildBriefDiligence", () => {
  it("ticks nothing when nothing is on record", () => {
    expect(doneLabels(nothingOnRecord)).toEqual([]);
  });

  it("ticks every line only when every activity is on record", () => {
    const items = buildBriefDiligence(everythingOnRecord);

    expect(items.every((item) => item.done)).toBe(true);
    expect(items.map((item) => item.label)).toEqual([
      "Inquiry reviewed and approved",
      "Complete Application received",
      "Score generated",
      "Risk flags reviewed",
      "Documents reviewed",
      "External checks run",
      "Reviewer notes recorded",
      "Approved by a second reviewer",
      "Formal decision recorded",
    ]);
  });

  it("counts the inquiry as approved from its event or a later status", () => {
    expect(
      doneLabels({ ...nothingOnRecord, inquiryApprovalRecorded: true }),
    ).toContain("Inquiry reviewed and approved");
    expect(
      doneLabels({ ...nothingOnRecord, applicationStatus: "under_review" }),
    ).toContain("Inquiry reviewed and approved");

    for (const status of [
      "draft",
      "inquiry_submitted",
      "more_info_requested",
      "inquiry_rejected",
      null,
    ]) {
      expect(
        doneLabels({ ...nothingOnRecord, applicationStatus: status }),
      ).not.toContain("Inquiry reviewed and approved");
    }
  });

  it("does not tick risk flags until scored and every flag is resolved", () => {
    expect(doneLabels({ ...everythingOnRecord, scoreCount: 0 })).not.toContain(
      "Risk flags reviewed",
    );
    expect(
      doneLabels({ ...everythingOnRecord, unresolvedRiskFlagCount: 1 }),
    ).not.toContain("Risk flags reviewed");
  });

  it("does not tick documents when none were uploaded or any is unreviewed", () => {
    expect(
      doneLabels({ ...everythingOnRecord, documentCount: 0 }),
    ).not.toContain("Documents reviewed");
    expect(
      doneLabels({ ...everythingOnRecord, unreviewedDocumentCount: 1 }),
    ).not.toContain("Documents reviewed");
  });

  it("keeps approval and the formal decision as separate lines", () => {
    const approvedOnly = doneLabels({
      ...everythingOnRecord,
      decisionRecorded: false,
    });

    expect(approvedOnly).toContain("Approved by a second reviewer");
    expect(approvedOnly).not.toContain("Formal decision recorded");
  });
});

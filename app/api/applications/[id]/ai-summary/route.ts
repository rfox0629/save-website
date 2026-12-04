import { NextResponse } from "next/server";

import { generateReviewerSummary } from "@/lib/ai/reviewerSummary";
import { revokeBriefApprovalForMaterialChange } from "@/lib/brief-approval";
import { runStaffRoute } from "@/lib/staff-route";

// The AI call inside gives up after AI_CALL_DEADLINE_MS (50 seconds), so staff
// see why it failed rather than the platform ending the request first.
export const maxDuration = 60;

export async function POST(
  _request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  // Staff only: the synthesis is built from internal notes and diligence,
  // costs a paid AI call, and regenerating it revokes brief approval.
  return runStaffRoute("Unable to generate AI summary.", async () => {
    const summary = await generateReviewerSummary(params.id);

    // The reviewer summary feeds the donor-facing tier (its risks, strengths
    // and category confidences) and the category line donors read in the
    // library, so regenerating it is a material donor-facing change.
    const revocation = await revokeBriefApprovalForMaterialChange(
      params.id,
      "the AI reviewer summary was regenerated",
    );

    return NextResponse.json({
      ok: true,
      revoked: revocation.revoked,
      summary,
    });
  });
}

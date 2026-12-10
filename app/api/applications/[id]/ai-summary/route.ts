import { NextResponse } from "next/server";

import { generateReviewerSummary } from "@/lib/ai/reviewerSummary";
import { revokeBriefApprovalForMaterialChange } from "@/lib/brief-approval";
import { runStaffRoute } from "@/lib/staff-route";

// The AI call inside gives up after AI_CALL_DEADLINE_MS (50 seconds), so staff
// see why it failed rather than the platform ending the request first.
export const maxDuration = 60;

export async function POST(
  _request: Request,
  { params }: { params: { id: string } },
) {
  // Staff only: the synthesis is built from internal notes and diligence,
  // costs a paid AI call, and regenerating it revokes brief approval.
  return runStaffRoute("Unable to generate AI summary.", async () => {
    const summary = await generateReviewerSummary(params.id);

    // Donors no longer read the reviewer summary or a tier built from it
    // (decision M-3: lib/donor-brief-view.ts). Regenerating it still revokes
    // approval, as before: whether it should stop doing so is the founder's
    // decision, and revoking is the conservative side.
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

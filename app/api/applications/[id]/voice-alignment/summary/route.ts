import { NextResponse } from "next/server";

import { revokeBriefApprovalForMaterialChange } from "@/lib/brief-approval";
import { runStaffRoute } from "@/lib/staff-route";
import { generateVoiceAlignmentSummary } from "@/lib/voice-alignment";

// The AI call inside gives up after AI_CALL_DEADLINE_MS (50 seconds), so staff
// see why it failed rather than the platform ending the request first.
export const maxDuration = 60;

export async function POST(
  _request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to generate alignment summary.", async () => {
    const result = await generateVoiceAlignmentSummary(params.id);

    if (result.state === "insufficient_data") {
      return NextResponse.json({
        counts: {
          external: result.externalCount,
          internal: result.internalCount,
        },
        minimums: {
          external: result.minimumExternal,
          internal: result.minimumInternal,
        },
        ok: false,
        state: "insufficient_data",
      });
    }

    // The synthesis is what a Brief that includes Voice Alignment shows
    // donors under Relational Discernment, and its status moves the tier. A
    // new one after approval is a material change (review item N23): the
    // approval no longer describes what donors would read.
    const revocation = await revokeBriefApprovalForMaterialChange(
      params.id,
      "the Voice Alignment summary was regenerated",
    );

    return NextResponse.json({
      ok: true,
      revoked: revocation.revoked,
      state: "generated",
      summary: result.summary,
    });
  });
}

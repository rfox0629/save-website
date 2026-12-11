import { NextResponse } from "next/server";

import { BriefChangedError, ReviewActionError } from "@/lib/brief-versions";
import { runStaffRoute } from "@/lib/staff-route";
import {
  generateVoiceAlignmentSummary,
  recordVoiceAlignmentSummary,
} from "@/lib/voice-alignment";

// The AI call inside gives up after AI_CALL_DEADLINE_MS (50 seconds), so staff
// see why it failed rather than the platform ending the request first.
export const maxDuration = 60;

export async function POST(
  _request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to generate alignment summary.", async () => {
    // 1. The AI call: nothing is written, so a failure here changes nothing.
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

    // 2. Founder decision F-7 and USA-380. Donors never read the AI
    // synthesis: a Brief shows Voice Alignment only in the author's approved
    // statement. Its status, though, is a material finding (it moves the
    // tier), so a new synthesis that changes it withdraws the approval. The
    // synthesis, the Brief version and the withdrawal are saved together in
    // one transaction: if any part fails, none of it is saved.
    try {
      const recorded = await recordVoiceAlignmentSummary(
        params.id,
        result.summary,
      );

      return NextResponse.json({
        ok: true,
        revoked: recorded.revoked,
        state: "generated",
        summary: result.summary,
      });
    } catch (error) {
      if (error instanceof BriefChangedError) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      if (error instanceof ReviewActionError) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      throw error;
    }
  });
}

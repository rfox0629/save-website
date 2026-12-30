import { NextResponse } from "next/server";

import { runStaffRoute } from "@/lib/staff-route";
import {
  confirmVoiceAlignmentStatus,
  generateVoiceAlignmentSummary,
} from "@/lib/voice-alignment";

// The AI call inside gives up after AI_CALL_DEADLINE_MS (50 seconds), so staff
// see why it failed rather than the platform ending the request first.
export const maxDuration = 60;

/** Generates the AI synthesis: a suggestion for a reviewer to confirm. */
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

    return NextResponse.json({
      ok: true,
      state: "generated",
      summary: result.summary,
    });
  });
}

/** Records the status a reviewer confirmed (decision P-2). */
export async function PATCH(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to confirm the status.", async () => {
    const body = await request.json().catch(() => null);
    const { revoked } = await confirmVoiceAlignmentStatus(params.id, {
      generatedAt: body?.generated_at,
      note: body?.note,
      status: body?.status,
    });

    return NextResponse.json({ ok: true, revoked });
  });
}

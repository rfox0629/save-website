import { NextResponse } from "next/server";

import { runStaffRoute } from "@/lib/staff-route";
import { generateVoiceAlignmentSummary } from "@/lib/voice-alignment";

// The AI call inside gives up after AI_CALL_DEADLINE_MS (50 seconds), so staff
// see why it failed rather than the platform ending the request first.
export const maxDuration = 60;

export async function POST(
  _request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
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

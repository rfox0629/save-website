import { NextResponse } from "next/server";

import { revokeBriefApprovalForMaterialChange } from "@/lib/brief-approval";
import { runStaffRoute } from "@/lib/staff-route";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateVoiceAlignmentSummary } from "@/lib/voice-alignment";

// The AI call inside gives up after AI_CALL_DEADLINE_MS (50 seconds), so staff
// see why it failed rather than the platform ending the request first.
export const maxDuration = 60;

export async function POST(
  _request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to generate alignment summary.", async () => {
    const { data: previous } = await createAdminClient()
      .from("voice_alignment_summaries")
      .select("status")
      .eq("application_id", params.id)
      .maybeSingle();
    const previousStatus =
      (previous as { status: string } | null)?.status ?? null;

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

    // Founder decision F-7. Donors never read the AI synthesis: a Brief shows
    // Voice Alignment only in the author's approved statement. Its status,
    // though, is a material finding (it moves the tier), so a new synthesis
    // withdraws approval only when the status changed.
    const statusChanged = previousStatus !== result.summary.alignment_status;
    const revocation = statusChanged
      ? await revokeBriefApprovalForMaterialChange(
          params.id,
          `the Voice Alignment status changed (${previousStatus ?? "none"} to ${result.summary.alignment_status})`,
        )
      : { revoked: false };

    return NextResponse.json({
      ok: true,
      revoked: revocation.revoked,
      state: "generated",
      summary: result.summary,
    });
  });
}

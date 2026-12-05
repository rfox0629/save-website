import { NextResponse } from "next/server";

import { runStaffRoute } from "@/lib/staff-route";
import { createVoiceAlignmentRequest } from "@/lib/voice-alignment";

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to create feedback request.", async () => {
    const body = await request.json().catch(() => null);

    const result = await createVoiceAlignmentRequest(params.id, {
      relationship: body?.relationship,
      requestType: body?.requestType,
      respondentEmail: body?.respondentEmail,
      respondentName: body?.respondentName,
    });

    return NextResponse.json({
      inviteUrl: result.inviteUrl,
      ok: true,
      request: result.request,
    });
  });
}

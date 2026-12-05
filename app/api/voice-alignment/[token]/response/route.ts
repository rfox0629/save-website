import { NextResponse } from "next/server";

import { submitVoiceAlignmentResponse } from "@/lib/voice-alignment";
import {
  responseErrorStatus,
  VoiceAlignmentResponseError,
} from "@/lib/voice-alignment-invite";

/**
 * A respondent answers a Voice Alignment invitation. There is no session:
 * the token in the link is the respondent's only credential, so an unknown
 * link is 404, an expired one 410 and an answered one 409.
 */
export async function POST(
  request: Request,
  props: { params: Promise<{ token: string }> },
) {
  const params = await props.params;
  const body = await request.json().catch(() => null);

  try {
    await submitVoiceAlignmentResponse(params.token, body ?? {});

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof VoiceAlignmentResponseError) {
      return NextResponse.json(
        { error: error.message },
        { status: responseErrorStatus(error.reason) },
      );
    }

    // Anything else is ours, not the respondent's: keep the detail in the
    // server log rather than showing a database message to the public.
    console.error("Voice Alignment response could not be saved", error);

    return NextResponse.json(
      { error: "Unable to submit feedback response. Please try again." },
      { status: 500 },
    );
  }
}

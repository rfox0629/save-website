/**
 * Whether a Voice Alignment invitation can still be answered.
 *
 * The link in an invitation is the only thing a respondent holds, so it does
 * not stay valid forever: `voice_alignment_requests.expires_at` is set when
 * the invitation is created (30 days by default), and the database refuses a
 * response after it. The app checks the same rule first so a respondent gets
 * a clear page rather than an error.
 *
 * An invitation with no recorded expiry (only before the expiry migration has
 * been applied) is treated as open, which is how every invitation behaved
 * until then.
 */

export const VOICE_ALIGNMENT_INVITE_DAYS = 30;

export type VoiceAlignmentInviteState = "expired" | "open" | "responded";

export function isInviteExpired(
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (expiresAt === null || expiresAt === undefined) {
    return false;
  }

  const time = Date.parse(expiresAt);

  // A value that cannot be read is not a reason to accept a response.
  return Number.isNaN(time) || time <= now.getTime();
}

export function getInviteState(
  request: { expires_at?: string | null; status: string },
  hasResponse: boolean,
  now: Date = new Date(),
): VoiceAlignmentInviteState {
  if (hasResponse || request.status === "responded") {
    return "responded";
  }

  return isInviteExpired(request.expires_at, now) ? "expired" : "open";
}

export const INVITE_EXPIRED_MESSAGE =
  "This invitation has expired. If you would still like to share your perspective, please ask the person at SAVE who contacted you for a new link.";

/** A response the respondent's link cannot take, and why. */
export class VoiceAlignmentResponseError extends Error {
  constructor(
    readonly reason: "expired" | "invalid" | "not_found" | "responded",
    message: string,
  ) {
    super(message);
    this.name = "VoiceAlignmentResponseError";
  }
}

export function responseErrorStatus(
  reason: VoiceAlignmentResponseError["reason"],
): 400 | 404 | 409 | 410 {
  switch (reason) {
    case "expired":
      return 410;
    case "not_found":
      return 404;
    case "responded":
      return 409;
    default:
      return 400;
  }
}

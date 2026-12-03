import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A per-application token proving a request came from SAVE's own server.
 *
 * The Complete Application submission starts background vetting by calling
 * `/api/vetting/[id]/run` on this deployment. That call used to carry the raw
 * Supabase service-role key in a header. The key never needs to leave the
 * server: an HMAC derived from it, bound to one application id, proves the same
 * thing and is useless for anything else if it is ever logged or intercepted.
 */
function secret() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!key) {
    return null;
  }

  return key;
}

export function vettingRunToken(applicationId: string) {
  const key = secret();

  if (!key) {
    return null;
  }

  return createHmac("sha256", key)
    .update(`save:vetting-run:${applicationId}`)
    .digest("hex");
}

export function isValidVettingRunToken(
  applicationId: string,
  presented: string | null | undefined,
) {
  const expected = vettingRunToken(applicationId);

  if (!expected || !presented || presented.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(Buffer.from(expected), Buffer.from(presented));
}

import { headers } from "next/headers";

/** This site's own address, for links in emails that must come back to it. */
export function getBaseUrl() {
  const headerList = headers();
  const origin = headerList.get("origin");

  if (origin) {
    return origin;
  }

  const protocol = headerList.get("x-forwarded-proto") ?? "http";
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host");

  if (host) {
    return `${protocol}://${host}`;
  }

  return process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
}

/**
 * Where an invitation email's link ends. The auth service adds the new
 * session after a "#", which only a page can read, so /auth/confirm (an
 * address the auth service already allows) passes it on to /welcome.
 */
export function getInvitationUrl() {
  return `${getBaseUrl()}/auth/confirm?next=${encodeURIComponent("/welcome")}`;
}

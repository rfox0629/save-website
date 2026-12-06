import type { PreviewLink } from "@/lib/supabase/types";

/**
 * Platform Preview links: one administrator-generated, read-only view of one
 * ministry from one perspective. The token is 256 random bits, shown once;
 * only its SHA-256 hash is stored, so a database read cannot recover a link.
 */
export const PREVIEW_SCOPES = ["ministry", "staff", "donor"] as const;
export type PreviewScope = (typeof PREVIEW_SCOPES)[number];

export const PREVIEW_SCOPE_LABELS: Record<PreviewScope, string> = {
  donor: "Donor Portal",
  ministry: "Ministry Portal",
  staff: "Staff Portal",
};

/** Lifetimes an administrator may choose. The database caps links at 30 days. */
export const PREVIEW_LIFETIME_HOURS = [24, 72, 168, 336] as const;
export const DEFAULT_PREVIEW_LIFETIME_HOURS = 168;
export const MAX_PREVIEW_LIFETIME_HOURS = 30 * 24;

/** 32 random bytes in base64url, as generatePreviewToken makes them. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isWellFormedPreviewToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_PATTERN.test(token);
}

export function isPreviewScope(value: unknown): value is PreviewScope {
  return (
    typeof value === "string" &&
    (PREVIEW_SCOPES as readonly string[]).includes(value)
  );
}

export function previewLifetimeHours(value: unknown) {
  const hours = Number(value);
  return (PREVIEW_LIFETIME_HOURS as readonly number[]).includes(hours)
    ? hours
    : null;
}

export type PreviewLinkState = "active" | "expired" | "revoked";

export function previewLinkState(
  link: Pick<PreviewLink, "expires_at" | "revoked_at">,
  now: Date = new Date(),
): PreviewLinkState {
  if (link.revoked_at) {
    return "revoked";
  }

  const expires = Date.parse(link.expires_at);
  if (Number.isNaN(expires) || expires <= now.getTime()) {
    return "expired";
  }

  return "active";
}

export function previewLinkPath(token: string) {
  return `/preview-link/${token}`;
}

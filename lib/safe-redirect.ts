/**
 * Only same-site paths may be used as a post-sign-in destination.
 *
 * `redirectTo` and `next` arrive in the query string, so anyone can craft a
 * SAVE sign-in link that, after a real sign-in, would otherwise forward the
 * person to an arbitrary site ("https://evil.example", "//evil.example",
 * "/\\evil.example"). A destination is accepted only when it is a single-slash
 * absolute path on this origin; anything else falls back.
 */
export function safeRedirectPath(
  value: string | null | undefined,
  fallback: string,
): string;
export function safeRedirectPath(
  value: string | null | undefined,
  fallback?: string | null,
): string | null;
export function safeRedirectPath(
  value: string | null | undefined,
  fallback: string | null = null,
): string | null {
  if (typeof value !== "string") {
    return fallback;
  }

  const candidate = value.trim();

  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.startsWith("/\\") ||
    /[\u0000-\u001f\\]/.test(candidate)
  ) {
    return fallback;
  }

  try {
    const base = "https://save.invalid";
    const resolved = new URL(candidate, base);

    if (resolved.origin !== base) {
      return fallback;
    }

    const path = `${resolved.pathname}${resolved.search}${resolved.hash}`;

    return path.startsWith("//") ? fallback : path;
  } catch {
    return fallback;
  }
}

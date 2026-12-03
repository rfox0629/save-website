/**
 * True only for absolute http(s) URLs. `new URL()` (and so `z.string().url()`)
 * also accepts `javascript:`, `data:` and other schemes, which become
 * script-running links the moment a ministry-supplied value is rendered as
 * an `href`.
 */
export function isWebUrl(value: string | null | undefined): value is string {
  if (!value) {
    return false;
  }

  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

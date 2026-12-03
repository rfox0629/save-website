/**
 * Rules for running evaluation more than once on the same application.
 * Kept free of server-only imports so they can be unit tested.
 */

/**
 * Statuses the automated pipeline may move an application out of. Anything
 * else — a formal decision, a declined inquiry — belongs to a person, and a
 * re-run of checks or scoring must leave it alone.
 */
export const PIPELINE_MOVABLE_STATUSES = [
  "vetting_submitted",
  "under_review",
  "hard_stop",
] as const;

/** Flags already on record, so a re-run does not file the same flag twice. */
export function newFlagsOnly<T extends { flag_code: string }>(
  flags: T[],
  existingCodes: Iterable<string>,
) {
  const seen = new Set(existingCodes);

  return flags.filter((flag) => {
    if (seen.has(flag.flag_code)) {
      return false;
    }

    seen.add(flag.flag_code);
    return true;
  });
}

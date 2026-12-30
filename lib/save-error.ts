/**
 * What a person reads when a save is refused or fails.
 *
 * SAVE's own database refusals (codes PT400 to PT409) are written for them.
 * Any other message names tables and constraints: it goes to the server log,
 * and they read the fallback.
 */
export function describeSaveError(
  error: { code?: string; message: string } | null | undefined,
  fallback = "This could not be saved. Please try again.",
) {
  if (error?.code?.startsWith("PT4")) {
    return error.message;
  }

  console.error(fallback, error);

  return fallback;
}

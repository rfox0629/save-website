/**
 * `requireReviewerMutationAccess` signals a missing session with
 * `Error("Unauthorized")` and a non-staff or deactivated one with
 * `Error("Forbidden")`. Routes that catch every error should still answer
 * those with 401 and 403, not a generic 400.
 */
export function accessErrorStatus(error: unknown): 401 | 403 | null {
  if (error instanceof ForbiddenError) {
    return 403;
  }

  if (!(error instanceof Error)) {
    return null;
  }

  if (error.message === "Unauthorized") {
    return 401;
  }

  if (error.message === "Forbidden") {
    return 403;
  }

  return null;
}

/**
 * A refusal that carries a message worth showing, such as an action only an
 * administrator may take. Answered with 403, and its message reaches the
 * caller unchanged.
 */
export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenError";
  }
}

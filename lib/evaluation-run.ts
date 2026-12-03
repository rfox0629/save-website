/**
 * Starting SAVE's evaluation run (external checks, then scoring) after a
 * ministry submits its Complete Application, and noticing when one never
 * finished. Kept free of server-only imports so it can be unit tested.
 */

/** How many times the submission tries to start the run. */
export const RUN_START_ATTEMPTS = 3;

/** How long one attempt waits for the run route to answer. */
export const RUN_START_ATTEMPT_TIMEOUT_MS = 10_000;

/** The pause before the second and third attempts. */
const RUN_START_RETRY_DELAYS_MS = [1_000, 2_000];

/**
 * The run route stops after 60 seconds. A submission with no score this long
 * afterwards was not evaluated: its run failed to start or stopped early.
 */
export const EVALUATION_STALLED_AFTER_MS = 5 * 60_000;

export type RunStartResult =
  | { started: true }
  | { reason: string; started: false };

type StartOptions = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  token: string;
  url: string;
};

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** A server error, a timeout or rate limit: worth another attempt. */
function isRetryableStatus(status: number) {
  return status >= 500 || status === 408 || status === 429;
}

/**
 * Asks the run route to start the evaluation, trying again after a network
 * error, a timeout or a server error. A refusal (401, 403, 404) is not retried:
 * asking again would get the same answer.
 *
 * The run route answers as soon as the run is scheduled, so an attempt that
 * times out almost certainly did not start one.
 */
export async function startEvaluationRun({
  fetchImpl = fetch,
  sleep = wait,
  token,
  url,
}: StartOptions): Promise<RunStartResult> {
  let reason = "the run was not attempted";

  for (let attempt = 1; attempt <= RUN_START_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      RUN_START_ATTEMPT_TIMEOUT_MS,
    );

    try {
      const response = await fetchImpl(url, {
        headers: {
          "Content-Type": "application/json",
          "x-save-background-token": token,
        },
        method: "POST",
        signal: controller.signal,
      });

      if (response.ok) {
        return { started: true };
      }

      reason = `the run route answered ${response.status}`;

      if (!isRetryableStatus(response.status)) {
        return { reason, started: false };
      }
    } catch (error) {
      reason = controller.signal.aborted
        ? `the run route did not answer within ${RUN_START_ATTEMPT_TIMEOUT_MS / 1000} seconds`
        : `the run route could not be reached (${
            error instanceof Error ? error.message : String(error)
          })`;
    } finally {
      clearTimeout(timer);
    }

    const delay = RUN_START_RETRY_DELAYS_MS[attempt - 1];

    if (attempt < RUN_START_ATTEMPTS && delay !== undefined) {
      await sleep(delay);
    }
  }

  return { reason, started: false };
}

/**
 * Whether a submitted Complete Application is still waiting for the
 * evaluation that should have followed it.
 *
 * True when the application is still at `vetting_submitted`, the submission is
 * older than `EVALUATION_STALLED_AFTER_MS`, and no score has been calculated
 * since it. A successful run always writes a score and moves the status on.
 */
export function isEvaluationStalled({
  latestScoreCalculatedAt,
  now = Date.now(),
  status,
  vettingSubmittedAt,
}: {
  latestScoreCalculatedAt: string | null | undefined;
  now?: number;
  status: string;
  vettingSubmittedAt: string | null | undefined;
}) {
  if (status !== "vetting_submitted" || !vettingSubmittedAt) {
    return false;
  }

  const submittedMs = Date.parse(vettingSubmittedAt);

  if (
    Number.isNaN(submittedMs) ||
    now - submittedMs < EVALUATION_STALLED_AFTER_MS
  ) {
    return false;
  }

  if (!latestScoreCalculatedAt) {
    return true;
  }

  const scoredMs = Date.parse(latestScoreCalculatedAt);

  return Number.isNaN(scoredMs) || scoredMs < submittedMs;
}

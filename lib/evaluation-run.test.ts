// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EVALUATION_STALLED_AFTER_MS,
  isEvaluationStalled,
  RUN_START_ATTEMPT_TIMEOUT_MS,
  RUN_START_ATTEMPTS,
  startEvaluationRun,
} from "./evaluation-run";

/**
 * After a ministry submits its Complete Application, SAVE's server asks the
 * run route to start the evaluation. A failed start used to be tried once and
 * then forgotten, with the submission recorded and nothing evaluating it.
 */

const URL = "http://127.0.0.1:9/api/vetting/app-fixture/run";
const noPause = async () => undefined;

function answer(status: number) {
  return new Response(JSON.stringify({}), { status });
}

describe("startEvaluationRun", () => {
  it("starts the run on the first answer", async () => {
    const fetchImpl = vi.fn(async () => answer(200));

    await expect(
      startEvaluationRun({ fetchImpl, sleep: noPause, token: "t", url: URL }),
    ).resolves.toEqual({ started: true });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("x-save-background-token")).toBe("t");
  });

  it("tries again after a network error or a server error", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(answer(503))
      .mockResolvedValueOnce(answer(200));

    await expect(
      startEvaluationRun({ fetchImpl, sleep: noPause, token: "t", url: URL }),
    ).resolves.toEqual({ started: true });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("gives up after its attempts and says why", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const sleep = vi.fn(noPause);

    const result = await startEvaluationRun({
      fetchImpl,
      sleep,
      token: "t",
      url: URL,
    });

    expect(result).toEqual({
      reason: "the run route could not be reached (fetch failed)",
      started: false,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(RUN_START_ATTEMPTS);
    expect(sleep).toHaveBeenCalledTimes(RUN_START_ATTEMPTS - 1);
  });

  it("does not repeat a request the route refused", async () => {
    for (const status of [401, 403, 404]) {
      const fetchImpl = vi.fn(async () => answer(status));

      await expect(
        startEvaluationRun({ fetchImpl, sleep: noPause, token: "t", url: URL }),
      ).resolves.toEqual({
        reason: `the run route answered ${status}`,
        started: false,
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  describe("when the route never answers", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("abandons each attempt after its timeout", async () => {
      const fetchImpl = vi.fn(
        (_url: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      );

      const pending = startEvaluationRun({
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: noPause,
        token: "t",
        url: URL,
      });
      await vi.advanceTimersByTimeAsync(
        RUN_START_ATTEMPTS * RUN_START_ATTEMPT_TIMEOUT_MS,
      );

      await expect(pending).resolves.toEqual({
        reason: "the run route did not answer within 10 seconds",
        started: false,
      });
      expect(fetchImpl).toHaveBeenCalledTimes(RUN_START_ATTEMPTS);
    });
  });
});

describe("isEvaluationStalled", () => {
  const submitted = "2026-12-01T10:00:00.000Z";
  const submittedMs = Date.parse(submitted);
  const later = submittedMs + EVALUATION_STALLED_AFTER_MS + 1;

  it("flags a submission with no score once its run has had time", () => {
    expect(
      isEvaluationStalled({
        latestScoreCalculatedAt: null,
        now: later,
        status: "vetting_submitted",
        vettingSubmittedAt: submitted,
      }),
    ).toBe(true);
  });

  it("flags a submission whose only score is older than it", () => {
    expect(
      isEvaluationStalled({
        latestScoreCalculatedAt: "2026-11-30T10:00:00.000Z",
        now: later,
        status: "vetting_submitted",
        vettingSubmittedAt: submitted,
      }),
    ).toBe(true);
  });

  it("leaves a run that may still be in progress", () => {
    expect(
      isEvaluationStalled({
        latestScoreCalculatedAt: null,
        now: submittedMs + 60_000,
        status: "vetting_submitted",
        vettingSubmittedAt: submitted,
      }),
    ).toBe(false);
  });

  it("leaves an application that was scored after it was submitted", () => {
    expect(
      isEvaluationStalled({
        latestScoreCalculatedAt: "2026-12-01T10:00:40.000Z",
        now: later,
        status: "vetting_submitted",
        vettingSubmittedAt: submitted,
      }),
    ).toBe(false);
  });

  it("leaves an application the pipeline or staff have moved on", () => {
    for (const status of [
      "under_review",
      "hard_stop",
      "approved",
      "declined",
    ]) {
      expect(
        isEvaluationStalled({
          latestScoreCalculatedAt: null,
          now: later,
          status,
          vettingSubmittedAt: submitted,
        }),
      ).toBe(false);
    }
  });

  it("leaves an application whose Complete Application is not submitted", () => {
    expect(
      isEvaluationStalled({
        latestScoreCalculatedAt: null,
        now: later,
        status: "vetting_submitted",
        vettingSubmittedAt: null,
      }),
    ).toBe(false);
  });
});

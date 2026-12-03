// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Every route that makes an AI call stops after 60 seconds. These tests pin
 * down that an AI request which never answers gives up inside that limit, with
 * an error the caller can report, and that the request itself is cancelled.
 */

vi.mock("server-only", () => ({}));

const sdk = vi.hoisted(() => ({
  /** Options each OpenAI client was built with. */
  clients: [] as Array<Record<string, unknown>>,
  /** The abort signal each request was given, if any. */
  signals: [] as Array<AbortSignal | undefined>,
  /** When set, requests answer with this; otherwise they never answer. */
  answer: null as unknown,
}));

vi.mock("openai", () => {
  function request(_body: unknown, options?: { signal?: AbortSignal }) {
    sdk.signals.push(options?.signal);

    if (sdk.answer !== null) {
      return Promise.resolve(sdk.answer);
    }

    // Like the SDK: the request ends only if its signal aborts.
    return new Promise((_, reject) => {
      options?.signal?.addEventListener("abort", () =>
        reject(new Error("Request was aborted.")),
      );
    });
  }

  class OpenAI {
    chat = { completions: { create: request } };
    responses = { create: request };

    constructor(options: Record<string, unknown>) {
      sdk.clients.push(options);
    }
  }

  return { default: OpenAI };
});

import { analyzePdf, completeJson, completeWithWebSearch } from "./openai";

// Read when the client is first built, inside a test.
vi.stubEnv("OPENAI_API_KEY", "test-key-not-real");

/** Every limit a route sets on itself, in milliseconds. */
const ROUTE_LIMIT_MS = 60_000;

const calls = {
  analyzePdf: (options?: { signal?: AbortSignal }) =>
    analyzePdf("Analyse this.", "JVBERi0=", "fixture.pdf", 10, options),
  completeJson: (options?: { signal?: AbortSignal }) =>
    completeJson("Answer in JSON.", 10, options),
  completeWithWebSearch: (options?: { signal?: AbortSignal }) =>
    completeWithWebSearch("Search for this.", 10, options),
};

/** Tracks a promise without awaiting it, so time can be advanced meanwhile. */
function track(promise: Promise<unknown>) {
  const outcome: { reason?: unknown; status: string; value?: unknown } = {
    status: "pending",
  };

  promise.then(
    (value) => Object.assign(outcome, { status: "fulfilled", value }),
    (reason) => Object.assign(outcome, { reason, status: "rejected" }),
  );

  return outcome;
}

beforeEach(() => {
  sdk.answer = null;
  sdk.signals.length = 0;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("an AI request that never answers", () => {
  it.each(Object.entries(calls))(
    "%s gives up inside the route's limit and cancels the request",
    async (_name, call) => {
      const outcome = track(call());

      await vi.advanceTimersByTimeAsync(ROUTE_LIMIT_MS - 5_000);

      expect(outcome.status).toBe("rejected");
      expect(outcome.reason).toMatchObject({
        message: expect.stringMatching(/did not answer in time/),
        name: "AiTimeoutError",
      });
      expect(sdk.signals.at(-1)?.aborted).toBe(true);
    },
  );

  it.each(Object.entries(calls))(
    "%s stops as soon as the caller's own time runs out",
    async (_name, call) => {
      const run = new AbortController();
      const outcome = track(call({ signal: run.signal }));

      await vi.advanceTimersByTimeAsync(5_000);
      expect(outcome.status).toBe("pending");

      run.abort();
      await vi.advanceTimersByTimeAsync(0);

      expect(outcome.status).toBe("rejected");
      expect(outcome.reason).toMatchObject({ name: "AiTimeoutError" });
      expect(sdk.signals.at(-1)?.aborted).toBe(true);
    },
  );

  it("is never sent if the caller's time has already run out", async () => {
    const run = new AbortController();
    run.abort();

    const outcome = track(completeJson("Answer in JSON.", 10, run));
    await vi.advanceTimersByTimeAsync(0);

    expect(outcome.reason).toMatchObject({ name: "AiTimeoutError" });
    expect(sdk.signals.at(-1)?.aborted).toBe(true);
  });
});

describe("the OpenAI client", () => {
  it("retries at most once, each attempt inside the route's limit", async () => {
    sdk.answer = { choices: [{ message: { content: "{}" } }] };
    await completeJson("Answer in JSON.", 10);

    const options = sdk.clients.at(-1) ?? {};
    expect(options.maxRetries).toBeLessThanOrEqual(1);
    expect(options.timeout).toBeLessThan(ROUTE_LIMIT_MS);
  });

  it("returns an answer that arrives in time", async () => {
    sdk.answer = { choices: [{ message: { content: ' {"ok":true} ' } }] };
    await expect(completeJson("Answer in JSON.", 10)).resolves.toBe(
      '{"ok":true}',
    );

    sdk.answer = { output_text: " searched " };
    await expect(completeWithWebSearch("Search for this.", 10)).resolves.toBe(
      "searched",
    );
  });
});

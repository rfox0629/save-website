import "server-only";

import OpenAI from "openai";

/**
 * Shared OpenAI access for SAVE's AI features (reviewer summaries, voice
 * alignment synthesis, reputation checks, and document analysis).
 *
 * SAVE uses OpenAI for all AI functionality. The model is configurable via
 * OPENAI_MODEL so it can be tuned without a code change; the default is a
 * broadly available model that supports JSON responses, the web search tool,
 * and PDF file input.
 */

const DEFAULT_OPENAI_MODEL = "gpt-4o";

export const OPENAI_MODEL =
  process.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;

/**
 * The longest one AI request may take, retries included.
 *
 * The SDK's own default is ten minutes per attempt, with two retries. Every
 * route that makes an AI call stops after 60 seconds, so a slow answer used to
 * outlive the route: the platform ended the request with nothing recorded and
 * no error anyone could see. This deadline is shorter than those routes, so a
 * request that runs out of time fails with an `AiTimeoutError` the caller can
 * report.
 */
export const AI_CALL_DEADLINE_MS = 50_000;

/** Retries are only worth making while the deadline above still has room. */
const AI_MAX_RETRIES = 1;

export class AiTimeoutError extends Error {
  constructor() {
    super("The AI service did not answer in time. Try again in a few minutes.");
    this.name = "AiTimeoutError";
  }
}

export type AiCallOptions = {
  /**
   * Ends the call before its own deadline: for example when the evaluation
   * run's time for AI checks is used up.
   */
  signal?: AbortSignal;
};

let cachedClient: OpenAI | null = null;

export function getOpenAIClient(): OpenAI {
  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    console.error("OPENAI_API_KEY is not set: no AI content can be generated.");
    throw new Error("SAVE's AI service is not set up. Tell an administrator.");
  }

  if (!cachedClient) {
    cachedClient = new OpenAI({
      apiKey,
      maxRetries: AI_MAX_RETRIES,
      timeout: AI_CALL_DEADLINE_MS,
    });
  }

  return cachedClient;
}

/**
 * Runs one AI request under `AI_CALL_DEADLINE_MS`, or sooner if the caller's
 * signal ends first. The request itself is cancelled, and the caller gets an
 * `AiTimeoutError` even if the SDK is between retries or still reading a
 * response body when time runs out.
 */
async function withDeadline<T>(
  call: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_CALL_DEADLINE_MS);
  const abortWithOuter = () => controller.abort();

  if (outer?.aborted) {
    controller.abort();
  } else {
    outer?.addEventListener("abort", abortWithOuter, { once: true });
  }

  const expired = new Promise<never>((_, reject) => {
    const fail = () => reject(new AiTimeoutError());

    if (controller.signal.aborted) {
      fail();
    } else {
      controller.signal.addEventListener("abort", fail, { once: true });
    }
  });

  try {
    return await Promise.race([call(controller.signal), expired]);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new AiTimeoutError();
    }

    throw error;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", abortWithOuter);
  }
}

/**
 * Extract a JSON object substring from a model response. Tolerates ```json
 * fences and surrounding prose so behavior matches the previous implementation.
 */
export function extractJsonObject(text: string) {
  const fencedMatch = text.match(/```json\s*([\s\S]*?)```/i);
  const raw = fencedMatch?.[1] ?? text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");

  if (start === -1 || end === -1 || end <= start) {
    throw new Error("AI response did not contain valid JSON.");
  }

  return raw.slice(start, end + 1);
}

/**
 * Send a single text prompt and return the model's text output as a JSON
 * object string. Uses Chat Completions with a JSON response format; every
 * caller's prompt already instructs the model to return a JSON object.
 */
export async function completeJson(
  prompt: string,
  maxTokens: number,
  options: AiCallOptions = {},
): Promise<string> {
  const client = getOpenAIClient();

  const completion = await withDeadline(
    (signal) =>
      client.chat.completions.create(
        {
          model: OPENAI_MODEL,
          max_tokens: maxTokens,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: prompt }],
        },
        { signal },
      ),
    options.signal,
  );

  return completion.choices[0]?.message?.content?.trim() ?? "";
}

/**
 * Run a prompt with the OpenAI web search tool and return the text output.
 */
export async function completeWithWebSearch(
  prompt: string,
  maxOutputTokens: number,
  options: AiCallOptions = {},
): Promise<string> {
  const client = getOpenAIClient();

  const response = await withDeadline(
    (signal) =>
      client.responses.create(
        {
          model: OPENAI_MODEL,
          max_output_tokens: maxOutputTokens,
          tools: [{ type: "web_search_preview" }],
          input: prompt,
        },
        { signal },
      ),
    options.signal,
  );

  return (response.output_text ?? "").trim();
}

/**
 * Analyze a base64-encoded PDF alongside a text prompt and return the text
 * output.
 */
export async function analyzePdf(
  prompt: string,
  base64Pdf: string,
  filename: string,
  maxOutputTokens: number,
  options: AiCallOptions = {},
): Promise<string> {
  const client = getOpenAIClient();

  const response = await withDeadline(
    (signal) =>
      client.responses.create(
        {
          model: OPENAI_MODEL,
          max_output_tokens: maxOutputTokens,
          input: [
            {
              role: "user",
              content: [
                {
                  type: "input_file",
                  filename,
                  file_data: `data:application/pdf;base64,${base64Pdf}`,
                },
                { type: "input_text", text: prompt },
              ],
            },
          ],
        },
        { signal },
      ),
    options.signal,
  );

  return (response.output_text ?? "").trim();
}

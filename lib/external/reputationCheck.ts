import "server-only";

import {
  type AiCallOptions,
  completeWithWebSearch,
  extractJsonObject,
  OPENAI_MODEL,
} from "@/lib/ai/openai";
import type { CheckRow } from "@/lib/external/check-row";

type ReputationResult = {
  concern_summary: string;
  concerns_found: boolean;
  sources: string[];
  watchdog_listed: boolean;
  watchdog_notes: string;
};

function normalizeResult(value: unknown): ReputationResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The AI reputation response could not be parsed.");
  }

  const result = value as Record<string, unknown>;

  return {
    concern_summary:
      typeof result.concern_summary === "string" &&
      result.concern_summary.trim().length > 0
        ? result.concern_summary
        : "No significant concerns identified",
    concerns_found: Boolean(result.concerns_found),
    sources: Array.isArray(result.sources)
      ? result.sources.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
    watchdog_listed: Boolean(result.watchdog_listed),
    watchdog_notes:
      typeof result.watchdog_notes === "string" &&
      result.watchdog_notes.trim().length > 0
        ? result.watchdog_notes
        : "No watchdog listing identified",
  };
}

type EcfaResult = {
  ecfa_found?: boolean;
  sources?: string[];
  summary?: string;
};

function newsSearchPrompt(orgName: string, ein: string) {
  return `Research the Christian ministry named "${orgName}" (EIN: ${ein}).
Search for: any news articles, controversies, lawsuits, leadership scandals,
financial fraud allegations, or doctrinal concerns.
Also check if they appear in ministry watchdog sites like MinistryWatch or ECFA.

Respond ONLY with a JSON object:
{
  "concerns_found": boolean,
  "concern_summary": "string describing any concerns found, or 'No significant concerns identified' if clean",
  "sources": ["url1", "url2"],
  "watchdog_listed": boolean,
  "watchdog_notes": "string"
}`;
}

function ecfaSearchPrompt(orgName: string) {
  return `Search: "${orgName} ECFA member site:ecfa.org"
Check whether this organization appears on ECFA's site as a current or historical member.

Respond ONLY with a JSON object:
{
  "ecfa_found": boolean,
  "summary": "string",
  "sources": ["url1", "url2"]
}`;
}

/** Searches the web for news and watchdog concerns. */
export async function searchNews(
  orgName: string,
  ein: string,
  options: AiCallOptions = {},
): Promise<CheckRow[]> {
  const parsed = normalizeResult(
    JSON.parse(
      extractJsonObject(
        await completeWithWebSearch(
          newsSearchPrompt(orgName, ein),
          1024,
          options,
        ),
      ),
    ),
  );

  return [
    {
      raw_result: { ...parsed, model: OPENAI_MODEL },
      score_impact: parsed.concerns_found ? -1 : 1,
      source: "news_search",
      status: parsed.concerns_found ? "flag" : "pass",
      summary: parsed.concern_summary,
    },
  ];
}

/** Searches the web for an ECFA listing. */
export async function searchEcfa(
  orgName: string,
  options: AiCallOptions = {},
): Promise<CheckRow[]> {
  const parsed = JSON.parse(
    extractJsonObject(
      await completeWithWebSearch(ecfaSearchPrompt(orgName), 512, options),
    ),
  ) as EcfaResult;

  return [
    {
      raw_result: parsed,
      score_impact: null,
      source: "ecfa_search",
      status: parsed.ecfa_found ? "pass" : "not_applicable",
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim().length > 0
          ? parsed.summary
          : "No ECFA listing found",
    },
  ];
}

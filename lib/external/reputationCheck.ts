import "server-only";

import {
  type AiCallOptions,
  completeWithWebSearch,
  extractJsonObject,
  OPENAI_MODEL,
} from "@/lib/ai/openai";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";

type ReputationResult = {
  concern_summary: string;
  concerns_found: boolean;
  sources: string[];
  watchdog_listed: boolean;
  watchdog_notes: string;
};

type ReputationCheckResult = ReputationResult & {
  ecfa_summary: string;
  status: "flag" | "pass";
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

/**
 * Searches the web for news and watchdog concerns, and for an ECFA listing.
 *
 * The two searches are independent, so they run at the same time to fit the
 * evaluation run's time limit. Each source's earlier result is replaced only
 * once its new answer has arrived: a search that fails or runs out of time
 * leaves the evidence an earlier run recorded, rather than deleting it and
 * recording nothing.
 */
export async function checkReputation(
  orgName: string,
  ein: string,
  applicationId: string,
  options: AiCallOptions = {},
): Promise<ReputationCheckResult> {
  const admin = createAdminClient();
  const db = admin;

  const replaceCheck = async (
    source: "ecfa_search" | "news_search",
    row: Omit<
      Database["public"]["Tables"]["external_checks"]["Insert"],
      "application_id" | "source"
    >,
  ) => {
    await db
      .from("external_checks")
      .delete()
      .eq("application_id", applicationId)
      .eq("source", source);

    await db.from("external_checks").insert({
      ...row,
      application_id: applicationId,
      source,
    } satisfies Database["public"]["Tables"]["external_checks"]["Insert"]);
  };

  const [news, ecfa] = await Promise.allSettled([
    completeWithWebSearch(newsSearchPrompt(orgName, ein), 1024, options).then(
      async (responseText) => {
        const parsed = normalizeResult(
          JSON.parse(extractJsonObject(responseText)),
        );
        const status = parsed.concerns_found ? "flag" : "pass";

        await replaceCheck("news_search", {
          raw_result: {
            ...parsed,
            model: OPENAI_MODEL,
          },
          score_impact: parsed.concerns_found ? -1 : 1,
          status,
          summary: parsed.concern_summary,
        });

        return { parsed, status } as const;
      },
    ),
    completeWithWebSearch(ecfaSearchPrompt(orgName), 512, options).then(
      async (ecfaResponseText) => {
        const ecfaRaw = JSON.parse(
          extractJsonObject(ecfaResponseText),
        ) as EcfaResult;

        const ecfaSummary =
          typeof ecfaRaw.summary === "string" &&
          ecfaRaw.summary.trim().length > 0
            ? ecfaRaw.summary
            : "No ECFA listing found";

        await replaceCheck("ecfa_search", {
          raw_result: ecfaRaw,
          score_impact: null,
          status: ecfaRaw.ecfa_found ? "pass" : "not_applicable",
          summary: ecfaSummary,
        });

        return ecfaSummary;
      },
    ),
  ]);

  if (news.status === "rejected") {
    throw news.reason;
  }

  if (ecfa.status === "rejected") {
    throw ecfa.reason;
  }

  return {
    ...news.value.parsed,
    ecfa_summary: ecfa.value,
    status: news.value.status,
  };
}

import "server-only";

import {
  type AiCallOptions,
  analyzePdf,
  extractJsonObject,
  OPENAI_MODEL,
} from "@/lib/ai/openai";
import type { CheckRow } from "@/lib/external/check-row";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Document, Json } from "@/lib/supabase/types";

type AnalysisSource = "990_analysis" | "bylaws_analysis" | "doctrinal_analysis";

type AnalysisConfig = {
  prompt: string;
  source: AnalysisSource;
};

/** What the AI is asked about this kind of document; null when nothing is. */
export function getDocumentAnalysis(
  documentType: string,
): AnalysisConfig | null {
  const normalized = documentType.toLowerCase();

  if (normalized === "990" || normalized.includes("form_990")) {
    return {
      prompt: `Analyze this IRS Form 990. Extract and return ONLY a JSON object:
{
  "total_revenue": number,
  "total_expenses": number,
  "program_expenses": number,
  "management_expenses": number,
  "fundraising_expenses": number,
  "program_ratio": number,
  "executive_compensation": number,
  "year": number,
  "concerns": ["list any red flags like unusually high exec pay, large related-party transactions, etc"],
  "summary": "2-3 sentence plain English summary of financial health"
}`,
      source: "990_analysis",
    };
  }

  if (normalized.includes("doctrinal")) {
    return {
      prompt:
        'Analyze this doctrinal statement. Return JSON: { "gospel_clear": boolean, "scripture_position": string, "concerns": [], "summary": string }',
      source: "doctrinal_analysis",
    };
  }

  if (normalized.includes("bylaws")) {
    return {
      prompt:
        'Analyze these bylaws. Return JSON: { "board_independence_clear": boolean, "conflict_of_interest_mentioned": boolean, "removal_process_defined": boolean, "concerns": [], "summary": string }',
      source: "bylaws_analysis",
    };
  }

  return null;
}

/** Analyses one 990, set of bylaws or doctrinal statement on file. */
export async function analyzeDocument(
  document: Pick<Document, "file_name" | "id" | "storage_path">,
  config: AnalysisConfig,
  options: AiCallOptions = {},
): Promise<CheckRow[]> {
  const { data, error } = await createAdminClient()
    .storage.from("ministry-documents")
    .download(document.storage_path);

  if (error || !data) {
    throw new Error(
      error?.message ?? `Unable to download ${document.file_name}.`,
    );
  }

  const parsed = JSON.parse(
    extractJsonObject(
      await analyzePdf(
        config.prompt,
        Buffer.from(await data.arrayBuffer()).toString("base64"),
        document.file_name,
        1500,
        options,
      ),
    ),
  ) as Record<string, Json>;

  // No list is no answer, which is not the same as no concerns.
  if (!Array.isArray(parsed.concerns)) {
    throw new Error("The AI analysis did not say whether it had concerns.");
  }

  const concerns = parsed.concerns.filter(
    (item) => typeof item === "string" && item.trim().length > 0,
  );

  return [
    {
      raw_result: {
        ...parsed,
        document_id: document.id,
        document_name: document.file_name,
        model: OPENAI_MODEL,
      },
      score_impact: null,
      source: config.source,
      status: concerns.length > 0 ? "flag" : "pass",
      summary:
        typeof parsed.summary === "string"
          ? parsed.summary
          : "Document analysis completed.",
    },
  ];
}

import "server-only";

import {
  type AiCallOptions,
  analyzePdf,
  extractJsonObject,
  OPENAI_MODEL,
} from "@/lib/ai/openai";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database, Document } from "@/lib/supabase/types";

type AnalysisSource = "990_analysis" | "bylaws_analysis" | "doctrinal_analysis";

type AnalysisConfig = {
  prompt: string;
  source: AnalysisSource;
};

function getDocumentConfig(documentType: string): AnalysisConfig | null {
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

function getStatusFromAnalysis(result: unknown) {
  const concerns =
    result &&
    typeof result === "object" &&
    !Array.isArray(result) &&
    Array.isArray((result as Record<string, unknown>).concerns)
      ? ((result as Record<string, unknown>).concerns as unknown[]).filter(
          (item) => typeof item === "string" && item.trim().length > 0,
        )
      : [];

  return {
    concerns,
    status: concerns.length > 0 ? "flag" : "pass",
    summary:
      result &&
      typeof result === "object" &&
      !Array.isArray(result) &&
      typeof (result as Record<string, unknown>).summary === "string"
        ? ((result as Record<string, unknown>).summary as string)
        : "Document analysis completed.",
  };
}

async function analyzeSingleDocument(
  document: Document,
  applicationId: string,
  options: AiCallOptions,
) {
  const config = getDocumentConfig(document.document_type);

  if (!config) {
    return null;
  }

  const admin = createAdminClient();
  const { data, error } = await admin.storage
    .from("ministry-documents")
    .download(document.storage_path);

  if (error || !data) {
    throw new Error(
      error?.message ?? `Unable to download ${document.file_name}.`,
    );
  }

  const arrayBuffer = await data.arrayBuffer();
  const base64data = Buffer.from(arrayBuffer).toString("base64");

  const responseText = await analyzePdf(
    config.prompt,
    base64data,
    document.file_name,
    1500,
    options,
  );

  const parsed = JSON.parse(extractJsonObject(responseText)) as Record<
    string,
    unknown
  >;
  const { status, summary } = getStatusFromAnalysis(parsed);

  const db = admin;
  await db
    .from("external_checks")
    .delete()
    .eq("application_id", applicationId)
    .eq("source", config.source)
    .filter("raw_result->>document_id", "eq", document.id);

  await db.from("external_checks").insert({
    application_id: applicationId,
    raw_result: {
      ...parsed,
      document_id: document.id,
      document_name: document.file_name,
      model: OPENAI_MODEL,
    },
    score_impact: null,
    source: config.source,
    status,
    summary,
  } satisfies Database["public"]["Tables"]["external_checks"]["Insert"]);

  return {
    documentId: document.id,
    source: config.source,
    status,
    summary,
  };
}

/**
 * Analyses each 990, bylaws and doctrinal statement on file.
 *
 * The documents are analysed at the same time, so that several of them still
 * fit inside the evaluation run's time limit, and one that fails does not stop
 * the others. A document's earlier analysis is replaced only when its new one
 * has arrived. If any document could not be analysed, this rejects after the
 * others have been recorded, so the run reports it.
 */
export async function analyzeDocuments(
  applicationId: string,
  options: AiCallOptions = {},
) {
  const admin = createAdminClient();
  const { data: documents, error } = await admin
    .from("documents")
    .select("*")
    .eq("application_id", applicationId)
    .order("uploaded_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  const relevantDocuments = ((documents ?? []) as Document[]).filter(
    (document) => Boolean(getDocumentConfig(document.document_type)),
  );

  const settled = await Promise.allSettled(
    relevantDocuments.map((document) =>
      analyzeSingleDocument(document, applicationId, options),
    ),
  );

  const failures = settled.flatMap((result, index) =>
    result.status === "rejected"
      ? [
          `${relevantDocuments[index]?.file_name ?? "a document"}: ${
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason)
          }`,
        ]
      : [],
  );

  if (failures.length > 0) {
    throw new Error(
      `Document analysis failed for ${failures.length} of ${relevantDocuments.length} documents. ${failures.join("; ")}`,
    );
  }

  return settled.flatMap((result) =>
    result.status === "fulfilled" && result.value ? [result.value] : [],
  );
}

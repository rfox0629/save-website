import "server-only";

import {
  fetchPublicPage,
  PublicFetchError,
  type PublicFetchOptions,
  toWebsiteUrl,
} from "@/lib/external/public-fetch";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";

const DOCTRINAL_TERMS = [
  "statement of faith",
  "what we believe",
  "doctrine",
  "beliefs",
] as const;
const GOSPEL_TERMS = ["gospel", "jesus", "salvation", "christ"] as const;
const FINANCIAL_TERMS = [
  "annual report",
  "financials",
  "form 990",
  "audited",
] as const;
const STAFF_TERMS = ["staff", "team", "leadership", "board"] as const;

type WebsiteCheckResult = {
  doctrinal_found: boolean;
  financial_found: boolean;
  gospel_found: boolean;
  staff_found: boolean;
  status: "fail" | "flag" | "pass";
  summary: string;
};

function containsAnyTerm(haystack: string, terms: readonly string[]) {
  return terms.some((term) => haystack.includes(term));
}

function buildSummary(result: Omit<WebsiteCheckResult, "status" | "summary">) {
  const found: string[] = [];
  const missing: string[] = [];

  if (result.doctrinal_found) found.push("doctrinal language");
  else missing.push("doctrinal language");

  if (result.gospel_found) found.push("gospel language");
  else missing.push("gospel language");

  if (result.financial_found) found.push("financial transparency terms");
  else missing.push("financial transparency terms");

  if (result.staff_found) found.push("staff/leadership information");
  else missing.push("staff/leadership information");

  return `Found: ${found.join(", ") || "none"}. Missing: ${missing.join(", ") || "none"}.`;
}

const UNREACHABLE_SUMMARY = "Website returned error or is unreachable";
const NOT_PUBLIC_SUMMARY =
  "Website was not checked: the address given is not a public website.";

export async function checkWebsite(
  websiteUrl: string,
  applicationId: string,
  // Tests only: lets a local server stand in for a public website.
  fetchOptions?: PublicFetchOptions,
): Promise<WebsiteCheckResult> {
  const admin = createAdminClient();
  const db = admin;
  const normalizedUrl = toWebsiteUrl(websiteUrl);

  await db
    .from("external_checks")
    .delete()
    .eq("application_id", applicationId)
    .eq("source", "website");

  const recordFlag = async (
    summary: string,
    rawResult: Record<string, string | number | boolean>,
  ): Promise<WebsiteCheckResult> => {
    await db.from("external_checks").insert({
      application_id: applicationId,
      raw_result: { url: normalizedUrl, ...rawResult },
      score_impact: null,
      source: "website",
      status: "flag",
      summary,
    } satisfies Database["public"]["Tables"]["external_checks"]["Insert"]);

    return {
      doctrinal_found: false,
      financial_found: false,
      gospel_found: false,
      staff_found: false,
      status: "flag",
      summary,
    };
  };

  // The address is the ministry's own input: only a public website is ever
  // fetched (see lib/external/public-fetch.ts).
  let page: Awaited<ReturnType<typeof fetchPublicPage>>;

  try {
    page = await fetchPublicPage(normalizedUrl, fetchOptions);
  } catch (error) {
    if (error instanceof PublicFetchError) {
      return recordFlag(
        error.reason === "not_public" || error.reason === "invalid_url"
          ? NOT_PUBLIC_SUMMARY
          : UNREACHABLE_SUMMARY,
        { reason: error.reason },
      );
    }

    return recordFlag(UNREACHABLE_SUMMARY, { reason: "network" });
  }

  if (!page.ok) {
    return recordFlag(UNREACHABLE_SUMMARY, { status: page.status });
  }

  const lowerHtml = page.body.toLowerCase();
  const doctrinal_found = containsAnyTerm(lowerHtml, DOCTRINAL_TERMS);
  const gospel_found = containsAnyTerm(lowerHtml, GOSPEL_TERMS);
  const financial_found = containsAnyTerm(lowerHtml, FINANCIAL_TERMS);
  const staff_found = containsAnyTerm(lowerHtml, STAFF_TERMS);

  const status = !gospel_found
    ? "fail"
    : gospel_found && doctrinal_found && staff_found
      ? "pass"
      : "flag";
  const summary = buildSummary({
    doctrinal_found,
    financial_found,
    gospel_found,
    staff_found,
  });

  await db.from("external_checks").insert({
    application_id: applicationId,
    raw_result: {
      checks: {
        doctrinal_found,
        financial_found,
        gospel_found,
        staff_found,
      },
      url: normalizedUrl,
    },
    score_impact: null,
    source: "website",
    status,
    summary,
  } satisfies Database["public"]["Tables"]["external_checks"]["Insert"]);

  return {
    doctrinal_found,
    financial_found,
    gospel_found,
    staff_found,
    status,
    summary,
  };
}

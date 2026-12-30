import "server-only";

import type { CheckRow } from "@/lib/external/check-row";
import {
  fetchPublicPage,
  PublicFetchError,
  type PublicFetchOptions,
  toWebsiteUrl,
} from "@/lib/external/public-fetch";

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

type TermsFound = {
  doctrinal_found: boolean;
  financial_found: boolean;
  gospel_found: boolean;
  staff_found: boolean;
};

function containsAnyTerm(haystack: string, terms: readonly string[]) {
  return terms.some((term) => haystack.includes(term));
}

function buildSummary(result: TermsFound) {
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
  // Tests only: lets a local server stand in for a public website.
  fetchOptions?: PublicFetchOptions,
): Promise<CheckRow[]> {
  const url = toWebsiteUrl(websiteUrl);
  const flagged = (
    summary: string,
    detail: Record<string, string | number>,
  ): CheckRow[] => [
    {
      raw_result: { url, ...detail },
      score_impact: null,
      source: "website",
      status: "flag",
      summary,
    },
  ];

  // The address is the ministry's own input: only a public website is ever
  // fetched (see lib/external/public-fetch.ts).
  let page: Awaited<ReturnType<typeof fetchPublicPage>>;

  try {
    page = await fetchPublicPage(url, fetchOptions);
  } catch (error) {
    if (error instanceof PublicFetchError) {
      return flagged(
        error.reason === "not_public" || error.reason === "invalid_url"
          ? NOT_PUBLIC_SUMMARY
          : UNREACHABLE_SUMMARY,
        { reason: error.reason },
      );
    }

    return flagged(UNREACHABLE_SUMMARY, { reason: "network" });
  }

  if (!page.ok) {
    return flagged(UNREACHABLE_SUMMARY, { status: page.status });
  }

  const html = page.body.toLowerCase();
  const found: TermsFound = {
    doctrinal_found: containsAnyTerm(html, DOCTRINAL_TERMS),
    financial_found: containsAnyTerm(html, FINANCIAL_TERMS),
    gospel_found: containsAnyTerm(html, GOSPEL_TERMS),
    staff_found: containsAnyTerm(html, STAFF_TERMS),
  };

  return [
    {
      raw_result: { checks: found, url },
      score_impact: null,
      source: "website",
      status: !found.gospel_found
        ? "fail"
        : found.doctrinal_found && found.staff_found
          ? "pass"
          : "flag",
      summary: buildSummary(found),
    },
  ];
}

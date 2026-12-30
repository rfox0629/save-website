import "server-only";

import type { CheckRow } from "@/lib/external/check-row";

type OrganizationPayload = {
  asset_amount: number | null;
  data_source: string | null;
  ein: number | null;
  income_amount: number | null;
  name: string | null;
  ntee_code: string | null;
  revenue_amount: number | null;
  ruling_date: string | null;
  state: string | null;
  subsection_code: number | string | null;
};

type FilingPayload = {
  compnsatncurrofcr?: number | null;
  feesforsrvcfundraising?: number | null;
  feesforsrvcmgmnt?: number | null;
  formtype?: number | string | null;
  noemplyeesw3cnt?: number | null;
  othrsalwages?: number | null;
  pdf_url?: string | null;
  tax_prd_yr?: number | null;
  totassetsend?: number | null;
  totfuncexpns?: number | null;
  totliabend?: number | null;
  totrevenue?: number | null;
};

type ProPublicaOrganizationResponse = {
  filings_with_data?: FilingPayload[];
  organization?: OrganizationPayload & {
    out_of_date_of_501c3?: boolean | null;
  };
};

function normalizeEin(ein: string) {
  return ein.replace(/\D/g, "");
}

function asNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatCurrency(value: number | null) {
  if (value === null) {
    return "n/a";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatRatio(value: number | null) {
  if (value === null) {
    return "n/a";
  }

  return `${Math.round(value * 100)}%`;
}

function getProgramExpenseRatio(filing: FilingPayload) {
  const totalExpenses = asNumber(filing.totfuncexpns);

  if (!totalExpenses || totalExpenses <= 0) {
    return null;
  }

  const managementExpenses = asNumber(filing.feesforsrvcmgmnt) ?? 0;
  const fundraisingExpenses = asNumber(filing.feesforsrvcfundraising) ?? 0;

  return Math.max(
    0,
    Math.min(
      1,
      (totalExpenses - managementExpenses - fundraisingExpenses) /
        totalExpenses,
    ),
  );
}

function getFilingStatus(programExpenseRatio: number | null) {
  if (programExpenseRatio === null) {
    return "flag" as const;
  }

  if (programExpenseRatio >= 0.7) {
    return "pass" as const;
  }

  if (programExpenseRatio >= 0.6) {
    return "flag" as const;
  }

  return "fail" as const;
}

function isNotFoundOrganization(organization: OrganizationPayload | undefined) {
  return (
    !organization ||
    organization.name === "Unknown Organization" ||
    organization.data_source === null
  );
}

/** The IRS record, and up to three years of Form 990 filings. */
export async function checkIRS(ein: string): Promise<CheckRow[]> {
  const response = await fetch(
    `https://projects.propublica.org/nonprofits/api/v2/organizations/${normalizeEin(ein)}.json`,
    {
      headers: {
        Accept: "application/json",
      },
      cache: "no-store",
      // Scoring waits for every check, and the run has a 60-second budget.
      // A lookup that hangs must fail on its own rather than take scoring
      // down with it.
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (!response.ok) {
    throw new Error(`IRS lookup failed with status ${response.status}.`);
  }

  const payload = (await response.json()) as ProPublicaOrganizationResponse;
  const organization = payload.organization;
  const filings = (payload.filings_with_data ?? [])
    .slice()
    .sort((left, right) => (right.tax_prd_yr ?? 0) - (left.tax_prd_yr ?? 0));

  if (isNotFoundOrganization(organization)) {
    return [
      {
        source: "irs_teos",
        status: "flag",
        summary: "EIN not found in IRS database",
        raw_result: payload,
        score_impact: null,
      },
    ];
  }

  const subsectionCode =
    organization?.subsection_code ??
    // ProPublica has used multiple key names historically; keep a fallback.
    ((payload.organization as Record<string, unknown> | undefined)?.subseccd as
      | number
      | string
      | null
      | undefined) ??
    null;
  const revocationFlag =
    ((payload.organization as Record<string, unknown> | undefined)
      ?.out_of_date_of_501c3 as boolean | null | undefined) ?? false;
  const irsStatus =
    revocationFlag === true
      ? "fail"
      : String(subsectionCode) === "3"
        ? "pass"
        : "flag";
  const rows: CheckRow[] = [
    {
      source: "irs_teos",
      status: irsStatus,
      summary:
        irsStatus === "fail"
          ? "Organization appears revoked or out of date as a 501(c)(3)."
          : `IRS record found for ${organization?.name ?? "organization"}${String(subsectionCode) === "3" ? " with 501(c)(3) status." : "."}`,
      raw_result: payload,
      score_impact: revocationFlag ? -100 : null,
    },
  ];
  const latestFiling = filings[0];

  if (latestFiling) {
    const ratio = getProgramExpenseRatio(latestFiling);
    const status = getFilingStatus(ratio);

    rows.push({
      source: "form_990",
      status,
      summary: `Latest Form 990 (${latestFiling.tax_prd_yr ?? "n/a"}): revenue ${formatCurrency(asNumber(latestFiling.totrevenue))}, expenses ${formatCurrency(asNumber(latestFiling.totfuncexpns))}, program ratio ${formatRatio(ratio)}.`,
      raw_result: latestFiling,
      score_impact: status === "pass" ? 2 : status === "flag" ? 0 : -2,
    });
  }

  return [
    ...rows,
    ...filings.slice(0, 3).map(
      (filing): CheckRow => ({
        source: `form_990_${filing.tax_prd_yr ?? "unknown"}`,
        status: getFilingStatus(getProgramExpenseRatio(filing)),
        summary: `Form 990 ${filing.tax_prd_yr ?? "n/a"}: revenue ${formatCurrency(asNumber(filing.totrevenue))}, expenses ${formatCurrency(asNumber(filing.totfuncexpns))}, assets ${formatCurrency(asNumber(filing.totassetsend))}.`,
        raw_result: filing,
        score_impact: null,
      }),
    ),
  ];
}

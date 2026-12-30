import "server-only";

import type { CheckRow } from "@/lib/external/check-row";

type CharityNavigatorResponse = {
  category?: {
    name?: string | null;
  } | null;
  cn_subject?: string | null;
  encompassRating?: {
    rating?: number | null;
    score?: number | null;
  } | null;
  overallRating?: {
    rating?: number | null;
    score?: number | null;
  } | null;
  scores?: {
    accountabilityFinance?: {
      score?: number | null;
    } | null;
    cultureAndCommunity?: {
      score?: number | null;
    } | null;
    impactAndMeasurement?: {
      score?: number | null;
    } | null;
    leadershipAndAdaptability?: {
      score?: number | null;
    } | null;
  } | null;
};

const SOURCE = "charity_navigator";

function normalizeEin(ein: string) {
  return ein.replace(/\D/g, "");
}

function asNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function getStatusForRating(rating: number | null) {
  if (rating === 4) {
    return {
      score_impact: 2,
      status: "pass" as const,
    };
  }

  if (rating === 3) {
    return {
      score_impact: 1,
      status: "pass" as const,
    };
  }

  if (rating === 2) {
    return {
      score_impact: 0,
      status: "flag" as const,
    };
  }

  if (rating === 1) {
    return {
      score_impact: -2,
      status: "fail" as const,
    };
  }

  return {
    score_impact: null,
    status: "not_applicable" as const,
  };
}

/** A result that carries no rating, and what the lookup said about itself. */
function noteRow(
  status: "flag" | "not_applicable",
  marker: "manual_review" | "not_configured" | "not_found",
  summary: string,
  note = summary,
): CheckRow {
  return {
    raw_result: { note, source: SOURCE, status: marker },
    score_impact: null,
    source: SOURCE,
    status,
    summary,
  };
}

export async function checkCharityNavigator(ein: string): Promise<CheckRow[]> {
  const apiKey = process.env.CHARITY_NAVIGATOR_API_KEY;

  if (!apiKey) {
    return [
      noteRow(
        "not_applicable",
        "not_configured",
        "Charity Navigator API not connected yet. Manual reviewer check required.",
      ),
    ];
  }

  try {
    const response = await fetch(
      `https://api.charitynavigator.org/v4/Organizations/${normalizeEin(ein)}?app_key=${encodeURIComponent(
        apiKey,
      )}`,
      {
        headers: {
          Accept: "application/json",
        },
        cache: "no-store",
        // Same budget as the IRS lookup: never let one source stall scoring.
        signal: AbortSignal.timeout(15_000),
      },
    );

    if (response.status === 404) {
      return [
        noteRow(
          "not_applicable",
          "not_found",
          "Not listed on Charity Navigator",
        ),
      ];
    }

    if (!response.ok) {
      throw new Error(
        `Charity Navigator lookup failed with status ${response.status}.`,
      );
    }

    const payload = (await response.json()) as CharityNavigatorResponse;
    const overallRating =
      asNumber(payload.overallRating?.rating) ??
      asNumber(payload.encompassRating?.rating);
    const accountabilityScore = asNumber(
      payload.scores?.accountabilityFinance?.score,
    );
    const financialScore = asNumber(
      payload.scores?.impactAndMeasurement?.score,
    );
    const note =
      overallRating === null
        ? "Not rated on Charity Navigator"
        : `${overallRating} stars — Financial: ${financialScore ?? "n/a"}, Accountability: ${accountabilityScore ?? "n/a"}`;

    return [
      {
        ...getStatusForRating(overallRating),
        raw_result: { ...payload, note, source: SOURCE, status: "found" },
        source: SOURCE,
        summary: note,
      },
    ];
  } catch (error) {
    const summary =
      "Charity Navigator lookup failed. Manual reviewer check required.";

    return [
      noteRow(
        "flag",
        "manual_review",
        summary,
        error instanceof Error ? error.message : summary,
      ),
    ];
  }
}

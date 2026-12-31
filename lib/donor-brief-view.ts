import type { BriefDiligenceItem } from "@/lib/brief-diligence";
import { getBriefRationale } from "@/lib/brief-shared";
import type { BriefValidity } from "@/lib/validity";

/**
 * The SAVE Brief as one document (founder decision F-4).
 *
 * The second reviewer approves a `DonorBriefDocument`, a snapshot of it is
 * kept as a read-only version (F-7), and donors read that snapshot: the same
 * document, rendered by the same component, everywhere. Staff therefore
 * approve exactly what donors see.
 *
 * Everything in the document comes from the Brief the author wrote, the
 * record of what SAVE did, and fixed sentences. The AI reviewer summary and
 * the AI Voice Alignment synthesis are staff aids and are never inputs here
 * (decision M-3, review item N1).
 *
 * Kept free of server-only imports so it can be unit tested and used by the
 * Brief editor's live preview.
 */

function nonEmpty(items: string[] | null | undefined) {
  return (items ?? []).map((item) => item.trim()).filter(Boolean);
}

/* ------------------------------------------------------------------------ */
/* External checks (founder decision F-5)                                    */
/* ------------------------------------------------------------------------ */

export type DonorCheckResult =
  | "Verified"
  | "No findings"
  | "Potential concern"
  | "Not performed";

export type DonorCheckRow = {
  label: string;
  result: DonorCheckResult;
  sentence: string;
};

export const NOT_PERFORMED_SENTENCE =
  "This check was not performed for this Brief.";

export const NO_FINDINGS_NOTE =
  "“No findings” means SAVE's search found nothing to report. It does not guarantee the absence of risk.";

type CheckSentences = {
  fail?: [DonorCheckResult, string];
  flag: [DonorCheckResult, string];
  /** `not_applicable` that is a real result (only Charity Navigator). */
  notApplicable?: [DonorCheckResult, string];
  pass: [DonorCheckResult, string];
};

/** The four checks, in a fixed order, each with fixed sentences. */
const DONOR_CHECKS: Array<{
  label: string;
  /** Used once a reviewer has recorded the result: it is theirs, not AI's. */
  reviewerSentences?: CheckSentences;
  sentences: CheckSentences;
  source: string;
}> = [
  {
    label: "IRS",
    sentences: {
      fail: [
        "Potential concern",
        "SAVE could not confirm current tax-exempt status in the IRS record; see Areas for donor awareness.",
      ],
      flag: [
        "Potential concern",
        "The IRS record needs follow-up; see Areas for donor awareness.",
      ],
      pass: ["Verified", "The IRS lists the ministry as tax-exempt."],
    },
    source: "irs_teos",
  },
  {
    label: "Charity Navigator",
    sentences: {
      flag: [
        "Potential concern",
        "Charity Navigator's information needs follow-up; see Areas for donor awareness.",
      ],
      // Charity Navigator records "not_applicable" when the ministry is not
      // listed or not rated: the lookup ran and found nothing to report.
      notApplicable: [
        "No findings",
        "Not rated by Charity Navigator. Most smaller ministries are not rated.",
      ],
      pass: ["Verified", "Rated by Charity Navigator."],
    },
    source: "charity_navigator",
  },
  {
    label: "Website",
    sentences: {
      flag: [
        "Potential concern",
        "Some website information did not match what the ministry told SAVE; see Areas for donor awareness.",
      ],
      pass: [
        "Verified",
        "The ministry's website is live and matches what it told SAVE.",
      ],
    },
    source: "website",
  },
  {
    label: "Public reports",
    reviewerSentences: {
      flag: [
        "Potential concern",
        "A public search found reports SAVE reviewed; see Areas for donor awareness.",
      ],
      pass: [
        "No findings",
        "A search of public news sources found no adverse reports.",
      ],
    },
    sentences: {
      flag: [
        "Potential concern",
        "An AI-assisted public search found reports SAVE reviewed; see Areas for donor awareness.",
      ],
      pass: [
        "No findings",
        "An AI-assisted search of public news sources found no adverse reports.",
      ],
    },
    source: "news_search",
  },
];

/**
 * A lookup that did not complete records why in its raw result. It was not
 * run, so it says nothing about the ministry. Once a reviewer has made the
 * check by hand and recorded what they found, it has been performed.
 */
const NOT_RUN_MARKERS = new Set(["manual_review", "not_configured"]);

export function checkWasNotRun(
  check: Pick<BriefCheck, "raw_status" | "recorded_by_reviewer">,
) {
  return (
    !check.recorded_by_reviewer &&
    check.raw_status !== null &&
    NOT_RUN_MARKERS.has(check.raw_status)
  );
}

/**
 * The External checks rows of a Brief: always the same four, each with a
 * result and a fixed sentence. A check that did not run, or whose result is
 * not one SAVE can state, is "Not performed": the Brief never implies a check
 * ran when it did not. No check's own summary is shown (it is a staff note or
 * AI-written text).
 *
 * `checks` must be newest first: the latest check for each source is used.
 */
export function getDonorCheckRows(
  checks: Array<Omit<BriefCheck, "checked_at">>,
): DonorCheckRow[] {
  return DONOR_CHECKS.map(({ label, reviewerSentences, source, ...entry }) => {
    const check = checks.find((item) => item.source === source);
    const sentences =
      check?.recorded_by_reviewer && reviewerSentences
        ? reviewerSentences
        : entry.sentences;
    let outcome: [DonorCheckResult, string] | undefined;

    if (check && !checkWasNotRun(check)) {
      switch (check.status) {
        case "pass":
          outcome = sentences.pass;
          break;
        case "flag":
          outcome = sentences.flag;
          break;
        case "fail":
          outcome = sentences.fail ?? sentences.flag;
          break;
        case "not_applicable":
          outcome = sentences.notApplicable;
          break;
        default:
          outcome = undefined;
      }
    }

    const [result, sentence] = outcome ?? [
      "Not performed" as const,
      NOT_PERFORMED_SENTENCE,
    ];

    return { label, result, sentence };
  });
}

export function hasPotentialConcern(rows: DonorCheckRow[]) {
  return rows.some((row) => row.result === "Potential concern");
}

/* ------------------------------------------------------------------------ */
/* The Brief document (F-4)                                                  */
/* ------------------------------------------------------------------------ */

export const ABOUT_THIS_BRIEF =
  "Written by one SAVE reviewer and independently approved by a second. A Brief reflects what SAVE found as of the date above; it is guidance for donors, not a guarantee.";

export type DonorBriefDocument = {
  /** Bumped if the document's shape changes, so old snapshots still render. */
  schemaVersion: 1;
  organization: {
    focus: string[];
    founded: number | null;
    location: string;
    name: string;
  };
  headline: string | null;
  /**
   * "March 2027": the month the Brief's current wording was written. Kept in
   * the snapshot; donors are shown the date of SAVE's decision instead (M-5).
   */
  assessedOn: string | null;
  recommendation: {
    level: string | null;
    rationale: string;
  };
  summary: string | null;
  commendations: string[];
  cautions: string[];
  /** The author's approved Voice Alignment statement, or null when not included. */
  voiceAlignment: string | null;
  externalChecks: {
    /** "March 2027": when the latest check ran; null when none did. */
    asOf: string | null;
    rows: DonorCheckRow[];
  };
  /** Null when the record could not be read: the Brief never claims what it cannot show. */
  diligence: BriefDiligenceItem[] | null;
  about: string;
};

/** What the Brief's author controls. */
export type BriefDocumentContent = {
  cautions: string[] | null;
  commendations: string[] | null;
  /** When the current wording was written (`donor_briefs.generated_at`). */
  generated_at: string | null;
  headline: string | null;
  include_voice_alignment: boolean;
  ministry_description: string | null;
  /** The author's reasons for the level; a fixed sentence stands in for none. */
  rationale: string | null;
  recommendation_level: string | null;
  voice_alignment_statement: string | null;
};

export type BriefCheck = {
  checked_at: string | null;
  /** What the automated lookup said about itself, such as "not_configured". */
  raw_status: string | null;
  /** False while the result is still the automated check's own. */
  recorded_by_reviewer: boolean;
  source: string;
  status: string | null;
};

/** What SAVE's record supplies around the author's words. */
export type BriefDocumentContext = {
  checks: BriefCheck[];
  diligence: BriefDiligenceItem[] | null;
  organization: {
    focus: string[];
    founded: number | null;
    location: string;
    name: string;
  };
};

export function formatMonthYear(value: string | null | undefined) {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    timeZone: "UTC",
    year: "numeric",
  }).format(date);
}

function latestCheckDate(checks: BriefDocumentContext["checks"]) {
  const times = checks
    .map((check) => Date.parse(check.checked_at ?? ""))
    .filter((time) => !Number.isNaN(time));

  return times.length > 0 ? new Date(Math.max(...times)).toISOString() : null;
}

export function buildDonorBriefDocument(
  context: BriefDocumentContext,
  content: BriefDocumentContent,
): DonorBriefDocument {
  const cautions = nonEmpty(content.cautions);
  const commendations = nonEmpty(content.commendations);
  const statement = content.voice_alignment_statement?.trim() || null;
  const includesVoiceAlignment = content.include_voice_alignment && statement;
  const rows = getDonorCheckRows(context.checks);

  return {
    schemaVersion: 1,
    organization: {
      focus: [...context.organization.focus],
      founded: context.organization.founded,
      location: context.organization.location,
      name: context.organization.name,
    },
    headline: content.headline?.trim() || null,
    assessedOn: formatMonthYear(content.generated_at),
    recommendation: {
      level: content.recommendation_level ?? null,
      rationale:
        content.rationale?.trim() ||
        getBriefRationale(content.recommendation_level, cautions),
    },
    summary: content.ministry_description?.trim() || null,
    commendations,
    cautions,
    voiceAlignment: includesVoiceAlignment ? statement : null,
    externalChecks: {
      asOf: formatMonthYear(latestCheckDate(context.checks)),
      rows,
    },
    diligence: context.diligence
      ? context.diligence.map((item) => ({
          done: item.done,
          label: item.label,
        }))
      : null,
    about: ABOUT_THIS_BRIEF,
  };
}

/**
 * JSON with object keys in sorted order, so the same document always gives
 * the same text, whatever order its keys were built in.
 */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));

    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  }

  return JSON.stringify(value ?? null);
}

/**
 * Reads a stored snapshot back as a document. Returns null for anything that
 * is not one, so a donor view fails closed rather than rendering a fragment.
 */
export function parseDonorBriefDocument(
  value: unknown,
): DonorBriefDocument | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const doc = value as Partial<DonorBriefDocument>;

  if (
    doc.schemaVersion !== 1 ||
    !doc.organization ||
    typeof doc.organization.name !== "string" ||
    !doc.recommendation ||
    !Array.isArray(doc.commendations) ||
    !Array.isArray(doc.cautions) ||
    !doc.externalChecks ||
    !Array.isArray(doc.externalChecks.rows) ||
    typeof doc.about !== "string"
  ) {
    return null;
  }

  return doc as DonorBriefDocument;
}

/* ------------------------------------------------------------------------ */
/* Library cards (founder decision F-6)                                      */
/* ------------------------------------------------------------------------ */

/**
 * The first `maxSentences` whole sentences of an approved text. A sentence is
 * never cut part-way (review item N22): if space is short, fewer sentences
 * are shown, never fewer words.
 */
export function getLeadingSentences(
  text: string | null | undefined,
  maxSentences: number,
) {
  if (!text?.trim()) {
    return null;
  }

  const normalized = text.replace(/\s+/g, " ").trim();
  const sentences = normalized.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [normalized];

  return sentences
    .slice(0, maxSentences)
    .map((sentence) => sentence.trim())
    .join(" ");
}

/**
 * One card in the donor library, as the browser receives it (F-6, N24).
 * Every field is displayed; nothing else is sent. There is no flag count,
 * score, Voice Alignment theme or reviewer identity: detailed findings live
 * in the Brief, in the approved words.
 */
export type PublishedBriefCard = {
  focus: string[];
  location: string;
  name: string;
  recommendation: string | null;
  slug: string;
  /** The first full sentence of the approved summary. */
  summary: string | null;
  validity: BriefValidity;
};

export function buildPublishedBriefCard({
  document,
  slug,
  validity,
}: {
  document: DonorBriefDocument;
  slug: string;
  validity: BriefValidity;
}): PublishedBriefCard {
  return {
    focus: [...document.organization.focus],
    location: document.organization.location,
    name: document.organization.name,
    recommendation: document.recommendation.level,
    slug,
    summary: getLeadingSentences(document.summary, 1),
    validity,
  };
}

/* ------------------------------------------------------------------------ */
/* Public summary (founder decision M-12)                                    */
/* ------------------------------------------------------------------------ */

/**
 * What anyone may read of a published Brief, without an account. The database
 * builds it from the approved version (public.brief_public_summary) and never
 * sends more; `buildPublicBriefSummary` makes the same thing for a preview,
 * which has no record to read.
 */
export type PublicBriefSummary = {
  about: string;
  /** How many areas for donor awareness the Brief has, and the first in full. */
  cautions: { count: number; first: string | null };
  /** The names of the external checks SAVE ran, without their results. */
  checksRun: string[];
  commendations: string[];
  headline: string | null;
  includesVoiceAlignment: boolean;
  organization: DonorBriefDocument["organization"];
  recommendation: DonorBriefDocument["recommendation"];
  slug: string;
  summary: string | null;
  validity: BriefValidity;
};

export function buildPublicBriefSummary({
  document,
  slug,
  validity,
}: {
  document: DonorBriefDocument;
  slug: string;
  validity: BriefValidity;
}): PublicBriefSummary {
  return {
    about: document.about,
    cautions: {
      count: document.cautions.length,
      first: document.cautions[0] ?? null,
    },
    checksRun: document.externalChecks.rows
      .filter((row) => row.result !== "Not performed")
      .map((row) => row.label),
    commendations: document.commendations,
    headline: document.headline,
    includesVoiceAlignment: Boolean(document.voiceAlignment),
    organization: document.organization,
    recommendation: document.recommendation,
    slug,
    summary: document.summary,
    validity,
  };
}

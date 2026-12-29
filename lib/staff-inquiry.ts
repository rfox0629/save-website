import {
  EXPLICIT_ANSWERS_MARKER,
  REFERRAL_SOURCE_OTHER,
  RETIRED_INQUIRY_DEFAULTS,
} from "@/lib/inquiry";
import {
  hasEarlierRiskWording,
  hasFiveYearWording,
  RISK_QUESTIONS,
  toRawRecord,
} from "@/lib/risk-disclosures";
import type { Database, Organizations } from "@/lib/supabase/types";

/**
 * Projects the ministry's submitted inquiry into the six sections it was
 * completed in, for read-only review by SAVE staff.
 *
 * This is a presentation projection over the canonical records — the
 * `organizations` row and the `inquiry_responses` row. Nothing is copied into
 * another table, and the AI reviewer summary is never the source of truth: it
 * is supplemental analysis shown separately.
 *
 * Two rules shape the output:
 *
 * 1. Some answers are stored twice. `board_compensated` and `files_990` are
 *    coarse booleans in their columns while `raw_data` keeps the option the
 *    ministry actually chose ("None compensated", "Exempt"). The stored label
 *    wins, because that is what the ministry said.
 * 2. Only finished, human-readable strings leave this module. Raw JSON, column
 *    names, empty values and developer terminology never reach a reviewer.
 */

type InquiryRow = Database["public"]["Tables"]["inquiry_responses"]["Row"];

type OrganizationLike = Pick<
  Organizations,
  | "countries"
  | "dba_name"
  | "ein"
  | "entity_type"
  | "geographic_scope"
  | "legal_name"
  | "primary_focus"
  | "state_of_incorporation"
  | "website_url"
  | "year_founded"
>;

export type InquirySectionRow = {
  /** True for free-text answers, which read better as prose than as a value. */
  narrative?: boolean;
  label: string;
  value: string;
};

export type InquirySection = {
  rows: InquirySectionRow[];
  title: string;
};

/**
 * The minimal shape of the query builder this module needs. Declaring it here
 * keeps the one query that reads a ministry's inquiry in a single tested place.
 */
export type InquiryQueryBuilder = {
  select: (columns: string) => {
    eq: (
      column: string,
      value: string,
    ) => {
      maybeSingle: () => PromiseLike<{ data: unknown }>;
    };
  };
};

/**
 * Reads one ministry's submitted inquiry, always filtered to a single
 * application. Scoping lives here so that no caller can accidentally fetch —
 * or render — another organisation's inquiry against this assessment.
 */
export function selectInquiryForApplication(
  from: (table: string) => InquiryQueryBuilder,
  applicationId: string,
) {
  return from("inquiry_responses")
    .select("*")
    .eq("application_id", applicationId)
    .maybeSingle();
}

function text(value: string | null | undefined): string | undefined {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed.length > 0 ? trimmed : undefined;
}

function yesNo(value: boolean | null | undefined): string | undefined {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return undefined;
}

function confirmed(value: boolean | null | undefined): string | undefined {
  if (value === true) return "Confirmed";
  if (value === false) return "Not confirmed";
  return undefined;
}

function list(
  values: readonly string[] | null | undefined,
): string | undefined {
  if (!Array.isArray(values)) return undefined;
  const cleaned = values.map((value) => text(value)).filter(Boolean);
  return cleaned.length > 0 ? cleaned.join(", ") : undefined;
}

function count(value: number | null | undefined): string | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString("en-US")
    : undefined;
}

/** A year is written plainly: 2025, never grouped as a count would be. */
function year(value: number | null | undefined): string | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? String(Math.trunc(value))
    : undefined;
}

function rawRecord(raw: InquiryRow["raw_data"]): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function rawText(
  raw: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = raw[key];
  return typeof value === "string" ? text(value) : undefined;
}

/**
 * How the ministry heard about SAVE. An "Other" answer carries the ministry's
 * own description ("Other — <description>"); any other choice is shown as
 * chosen, and a stray description is ignored.
 */
function referralSource(
  inquiry: Pick<InquiryRow, "referral_source">,
  raw: Record<string, unknown>,
): string | undefined {
  const source = text(inquiry.referral_source);

  if (source !== REFERRAL_SOURCE_OTHER) {
    return source;
  }

  const description = rawText(raw, "referral_source_other");
  return description ? `${source} — ${description}` : source;
}

function rawCount(
  raw: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = raw[key];
  return typeof value === "number" ? count(value) : undefined;
}

function rawBoolean(
  raw: Record<string, unknown>,
  key: string,
): boolean | undefined {
  const value = raw[key];
  return typeof value === "boolean" ? value : undefined;
}

function rawList(
  raw: Record<string, unknown>,
  key: string,
): string[] | undefined {
  const value = raw[key];
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : undefined;
}

/** Stored shorthand such as "501c3" is shown the way the form asked it. */
function entityType(value: string | null | undefined): string | undefined {
  const resolved = text(value);
  if (!resolved) return undefined;
  if (resolved === "501c3") return "501(c)(3)";
  if (resolved === "501c4") return "501(c)(4)";
  return resolved;
}

function section(title: string, rows: Array<InquirySectionRow | null>) {
  return {
    rows: rows.filter((row): row is InquirySectionRow => row !== null),
    title,
  };
}

function row(
  label: string,
  value: string | undefined,
  options: { narrative?: boolean } = {},
): InquirySectionRow | null {
  if (!value) return null;
  return options.narrative
    ? { label, narrative: true, value }
    : { label, value };
}

/** The moment the ministry submitted — not when the record was created. */
export function getInquirySubmittedAt(
  inquiry: Pick<InquiryRow, "submitted_at"> | null | undefined,
): string | null {
  return inquiry?.submitted_at ?? null;
}

function riskRows(inquiry: InquiryRow, raw: Record<string, unknown>) {
  const period = hasFiveYearWording(raw)
    ? " (last five years)"
    : hasEarlierRiskWording(inquiry)
      ? " (earlier wording, no time period)"
      : "";
  const earlier = toRawRecord(raw.risk_answers_earlier_wording);

  return RISK_QUESTIONS.flatMap(({ detailsField, field, label }) => [
    row(`${label}${period}`, yesNo(inquiry[field])),
    inquiry[field] === true
      ? row(`${label}: explanation`, rawText(raw, detailsField), {
          narrative: true,
        })
      : null,
    // Confirmed for five years after an earlier answer: both stay on record.
    hasFiveYearWording(raw) && typeof earlier[field] === "boolean"
      ? row(
          `${label}, as first answered (earlier wording)`,
          yesNo(earlier[field] as boolean),
        )
      : null,
  ]);
}

export function buildInquirySections(
  organization: OrganizationLike,
  inquiry: InquiryRow | null | undefined,
): InquirySection[] {
  if (!inquiry) {
    return [];
  }

  const raw = rawRecord(inquiry.raw_data);
  const scope = list(organization.geographic_scope);
  const countries = list(rawList(raw, "countries") ?? organization.countries);
  const isOrdained = text(inquiry.ordination_status) === "Ordained";
  const isLicensed = text(inquiry.ordination_status) === "Licensed";
  const statementPublic = rawBoolean(raw, "doctrinal_statement_public");

  return [
    section("Organization Identity", [
      row("Legal name", text(organization.legal_name)),
      row("Also known as", text(organization.dba_name)),
      row("EIN", text(organization.ein)),
      row("Year founded", year(organization.year_founded)),
      row("State of incorporation", text(organization.state_of_incorporation)),
      row("Entity type", entityType(organization.entity_type)),
      row("Primary focus", list(organization.primary_focus)),
      row("Geographic scope", scope),
      // Only meaningful when the ministry works beyond the United States.
      row("Countries served", countries),
      row("Website", text(organization.website_url)),
    ]),

    section("Leadership", [
      row("Lead name", text(inquiry.lead_name)),
      row("Years in role", count(inquiry.years_in_role)),
      row("Theological education", text(inquiry.theological_education)),
      row("Ordination status", text(inquiry.ordination_status)),
      // Conditional: only asked of an ordained leader.
      isOrdained ? row("Ordaining body", rawText(raw, "ordaining_body")) : null,
      isLicensed ? row("Licensing body", rawText(raw, "licensing_body")) : null,
      row("Board size", count(inquiry.board_size)),
      row(
        "Board compensation",
        rawText(raw, "board_compensated") ?? yesNo(inquiry.board_compensated),
      ),
    ]),

    section("Theological Foundation", [
      row("Denomination", text(inquiry.denomination)),
      row("Doctrinal statement published", yesNo(statementPublic)),
      // Conditional: only required when the statement is public.
      statementPublic
        ? row("Doctrinal statement", text(inquiry.doctrinal_statement_url))
        : null,
      row("View of scripture", text(inquiry.scripture_position)),
      row("Gospel clarity", text(inquiry.gospel_clarity)),
      row("Baptism position", text(inquiry.baptism_position)),
    ]),

    section("Financials", [
      row("Annual revenue range", text(inquiry.annual_revenue_range)),
      row("Funding sources", list(inquiry.funding_sources)),
      row(
        "Files Form 990",
        rawText(raw, "files_990") ?? yesNo(inquiry.files_990),
      ),
      row("Audit level", text(inquiry.audit_level)),
      row("Board-approved budget", yesNo(inquiry.board_approved_budget)),
    ]),

    section("Fruit & Reach", [
      row("Unique people reached (12 months)", count(inquiry.annual_reach)),
      row(
        "Ministry interactions (12 months)",
        rawCount(raw, "annual_interactions"),
      ),
      row("Key metric", text(inquiry.key_metric)),
      row("Media presence", rawText(raw, "media_presence_url")),
      row("References available", yesNo(inquiry.has_references)),
    ]),

    section("Discernment & Submit", [
      // These three are answered by every ministry; "No" is a real answer and
      // is always shown rather than hidden as an absent value.
      // Each says which wording it answers: the earlier one gave no period.
      ...riskRows(inquiry, raw),
      row(
        "Reason for seeking outside funding",
        text(inquiry.funding_rationale),
        { narrative: true },
      ),
      row("Heard about SAVE through", referralSource(inquiry, raw)),
      row(
        "Information is accurate and complete",
        confirmed(rawBoolean(raw, "attestation_complete")),
      ),
      row(
        "Understands SAVE will contact references and research independently",
        confirmed(rawBoolean(raw, "attestation_research")),
      ),
    ]),
  ];
}

/**
 * Which answers of an inquiry saved before explicit selection was required
 * equal the option the form used to pre-select. Each may be the ministry's
 * real answer or a default it never changed; the record cannot say which, so
 * staff confirm it with the ministry. Nothing is rewritten: the answers stay
 * exactly as submitted.
 *
 * An inquiry saved by the current form carries `EXPLICIT_ANSWERS_MARKER` and
 * returns nothing, because every answer in it was chosen.
 */
export function answersMatchingRetiredDefaults(
  organization: OrganizationLike,
  inquiry: InquiryRow | null | undefined,
): string[] {
  if (!inquiry) {
    return [];
  }

  const raw = rawRecord(inquiry.raw_data);

  if (raw.answer_form === EXPLICIT_ANSWERS_MARKER) {
    return [];
  }

  const defaults = RETIRED_INQUIRY_DEFAULTS;
  const stored: Array<[string, unknown, unknown]> = [
    [
      "State of incorporation",
      organization.state_of_incorporation,
      defaults.state_of_incorporation,
    ],
    ["Entity type", entityType(organization.entity_type), defaults.entity_type],
    [
      "Geographic scope",
      organization.geographic_scope?.[0],
      defaults.geographic_scope,
    ],
    ["Years in role", inquiry.years_in_role, defaults.years_in_role],
    [
      "Theological education",
      inquiry.theological_education,
      defaults.theological_education,
    ],
    [
      "Ordination status",
      inquiry.ordination_status,
      defaults.ordination_status,
    ],
    ["Board size", inquiry.board_size, defaults.board_size],
    [
      "Board compensation",
      rawText(raw, "board_compensated"),
      defaults.board_compensated,
    ],
    ["Denomination", inquiry.denomination, defaults.denomination],
    [
      "Doctrinal statement published",
      rawBoolean(raw, "doctrinal_statement_public"),
      defaults.doctrinal_statement_public,
    ],
    [
      "View of scripture",
      inquiry.scripture_position,
      defaults.scripture_position,
    ],
    ["Gospel clarity", inquiry.gospel_clarity, defaults.gospel_clarity],
    ["Baptism position", inquiry.baptism_position, defaults.baptism_position],
    [
      "Annual revenue range",
      inquiry.annual_revenue_range,
      defaults.annual_revenue_range,
    ],
    [
      "Files Form 990",
      rawText(raw, "files_990") ?? yesNo(inquiry.files_990),
      defaults.files_990,
    ],
    ["Audit level", inquiry.audit_level, defaults.audit_level],
    [
      "Board-approved budget",
      inquiry.board_approved_budget,
      defaults.board_approved_budget,
    ],
    ["People reached annually", inquiry.annual_reach, defaults.annual_reach],
    ["References available", inquiry.has_references, defaults.has_references],
    ["Legal action", inquiry.legal_action, defaults.legal_action],
    ["Moral failure", inquiry.moral_failure, defaults.moral_failure],
    [
      "Financial investigation",
      inquiry.financial_investigation,
      defaults.financial_investigation,
    ],
    [
      "Heard about SAVE through",
      inquiry.referral_source,
      defaults.referral_source,
    ],
  ];

  return stored
    .filter(([, value, retired]) => value === retired)
    .map(([label]) => label);
}

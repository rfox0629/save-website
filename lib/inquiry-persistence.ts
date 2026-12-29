import {
  EXPLICIT_ANSWERS_MARKER,
  REFERRAL_SOURCE_OTHER,
  type InquiryFormValues,
} from "@/lib/inquiry";

/**
 * An explanation belongs to a Yes, so changing the answer to No clears it. One
 * SAVE has already received is left as it is stored instead (`undefined` keeps
 * the stored value): staff were asked to follow it up.
 */
function explanation(
  answer: boolean | undefined,
  details: string | undefined,
  received: boolean,
) {
  if (answer === true) {
    return details?.trim() ?? null;
  }

  return received ? undefined : null;
}

/** A number the ministry left blank is stored as unanswered, never as 0. */
function enteredNumberOrNull(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Maps a draft to its rows. A draft is saved before it is complete, so any
 * answer may still be missing; a missing answer is stored as null (unanswered)
 * and never collapsed into a Yes, a No or an option the ministry did not pick.
 * `received` says SAVE already has a submission and reopened it.
 */
export function mapDraftToPersistence(
  values: Partial<InquiryFormValues>,
  { received = false }: { received?: boolean } = {},
) {
  return {
    inquiryResponse: {
      annual_reach: enteredNumberOrNull(values.annual_reach),
      annual_revenue_range: values.annual_revenue_range,
      audit_level: values.audit_level,
      baptism_position: values.baptism_position,
      board_approved_budget: values.board_approved_budget,
      board_compensated: values.board_compensated
        ? values.board_compensated !== "None compensated"
        : null,
      board_size: enteredNumberOrNull(values.board_size),
      denomination: values.denomination,
      doctrinal_statement_url: values.doctrinal_statement_public
        ? values.doctrinal_statement_url
        : null,
      files_990:
        values.files_990 === "Yes"
          ? true
          : values.files_990 === "No"
            ? false
            : null,
      financial_investigation: values.financial_investigation,
      funding_rationale: values.funding_rationale,
      funding_sources: values.funding_sources,
      gospel_clarity: values.gospel_clarity,
      has_references: values.has_references,
      key_metric: values.key_metric,
      lead_name: values.lead_name,
      legal_action: values.legal_action,
      moral_failure: values.moral_failure,
      ordination_status: values.ordination_status,
      raw_data: {
        answer_form: EXPLICIT_ANSWERS_MARKER,
        attestation_complete: values.attestation_complete,
        attestation_research: values.attestation_research,
        board_compensated: values.board_compensated,
        countries: values.countries,
        doctrinal_statement_public: values.doctrinal_statement_public,
        files_990: values.files_990,
        financial_investigation_details: explanation(
          values.financial_investigation,
          values.financial_investigation_details,
          received,
        ),
        legal_action_details: explanation(
          values.legal_action,
          values.legal_action_details,
          received,
        ),
        moral_failure_details: explanation(
          values.moral_failure,
          values.moral_failure_details,
          received,
        ),
        annual_interactions: enteredNumberOrNull(values.annual_interactions),
        licensing_body: values.licensing_body,
        media_presence_url: values.media_presence_url,
        ordaining_body: values.ordaining_body,
        // Only an "Other" referral is described; any other choice clears it.
        referral_source_other:
          values.referral_source === REFERRAL_SOURCE_OTHER
            ? (values.referral_source_other?.trim() ?? null)
            : null,
      },
      referral_source: values.referral_source,
      scripture_position: values.scripture_position,
      theological_education: values.theological_education,
      years_in_role: enteredNumberOrNull(values.years_in_role),
    },
    organization: {
      dba_name: values.dba_name || null,
      ein: values.ein,
      entity_type:
        values.entity_type === "501(c)(3)"
          ? "501c3"
          : values.entity_type === "501(c)(4)"
            ? "501c4"
            : values.entity_type,
      geographic_scope: values.geographic_scope
        ? [values.geographic_scope]
        : [],
      // Other countries go with a wider scope only. "United States" holds at
      // any scope, so saving a draft never blanks it.
      countries: (values.countries ?? []).filter(
        (country) =>
          country === "United States" ||
          values.geographic_scope === "International" ||
          values.geographic_scope === "Multi-national",
      ),
      legal_name: values.legal_name,
      primary_focus: (values.primary_focus ?? []).map((focus) =>
        focus === "Relief & development"
          ? "Relief/development"
          : focus === "Media & publishing"
            ? "Media/publishing"
            : focus,
      ),
      state_of_incorporation: values.state_of_incorporation,
      website_url: values.website_url || null,
      year_founded: enteredNumberOrNull(values.year_founded),
    },
  };
}

function rawText(value: unknown) {
  return typeof value === "string" ? value : undefined;
}

/**
 * Reads the answers kept in `inquiry_responses.raw_data` back into form
 * values when a draft is reopened. Anything of an unexpected type is left
 * unanswered rather than guessed.
 */
export function normalizeLoadedRawData(
  rawData: Record<string, unknown> | null,
) {
  return {
    attestation_complete:
      typeof rawData?.attestation_complete === "boolean"
        ? rawData.attestation_complete
        : undefined,
    attestation_research:
      typeof rawData?.attestation_research === "boolean"
        ? rawData.attestation_research
        : undefined,
    board_compensated:
      typeof rawData?.board_compensated === "string"
        ? rawData.board_compensated
        : undefined,
    countries: Array.isArray(rawData?.countries)
      ? rawData.countries.filter(
          (value): value is string => typeof value === "string",
        )
      : undefined,
    doctrinal_statement_public:
      typeof rawData?.doctrinal_statement_public === "boolean"
        ? rawData.doctrinal_statement_public
        : undefined,
    files_990:
      typeof rawData?.files_990 === "string" ? rawData.files_990 : undefined,
    media_presence_url:
      typeof rawData?.media_presence_url === "string"
        ? rawData.media_presence_url
        : undefined,
    ordaining_body:
      typeof rawData?.ordaining_body === "string"
        ? rawData.ordaining_body
        : undefined,
    licensing_body:
      typeof rawData?.licensing_body === "string"
        ? rawData.licensing_body
        : undefined,
    financial_investigation_details: rawText(
      rawData?.financial_investigation_details,
    ),
    legal_action_details: rawText(rawData?.legal_action_details),
    moral_failure_details: rawText(rawData?.moral_failure_details),
    referral_source_other:
      typeof rawData?.referral_source_other === "string"
        ? rawData.referral_source_other
        : undefined,
    annual_interactions:
      typeof rawData?.annual_interactions === "number"
        ? rawData.annual_interactions
        : undefined,
  };
}

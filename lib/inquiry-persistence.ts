import { EXPLICIT_ANSWERS_MARKER, type InquiryFormValues } from "@/lib/inquiry";

/** A number the ministry left blank is stored as unanswered, never as 0. */
function enteredNumberOrNull(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Maps a draft to its rows. A draft is saved before it is complete, so any
 * answer may still be missing; a missing answer is stored as null (unanswered)
 * and never collapsed into a Yes, a No or an option the ministry did not pick.
 */
export function mapDraftToPersistence(values: Partial<InquiryFormValues>) {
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
        annual_interactions: enteredNumberOrNull(values.annual_interactions),
        licensing_body: values.licensing_body,
        media_presence_url: values.media_presence_url,
        ordaining_body: values.ordaining_body,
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
      countries:
        values.geographic_scope === "International" ||
        values.geographic_scope === "Multi-national"
          ? (values.countries ?? [])
          : [],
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

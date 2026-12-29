import { z } from "zod";

import { RISK_QUESTIONS, riskAnswerIssues } from "@/lib/risk-disclosures";
import { isWebUrl } from "@/lib/web-url";

export const US_STATES = [
  "Alabama",
  "Alaska",
  "Arizona",
  "Arkansas",
  "California",
  "Colorado",
  "Connecticut",
  "Delaware",
  "Florida",
  "Georgia",
  "Hawaii",
  "Idaho",
  "Illinois",
  "Indiana",
  "Iowa",
  "Kansas",
  "Kentucky",
  "Louisiana",
  "Maine",
  "Maryland",
  "Massachusetts",
  "Michigan",
  "Minnesota",
  "Mississippi",
  "Missouri",
  "Montana",
  "Nebraska",
  "Nevada",
  "New Hampshire",
  "New Jersey",
  "New Mexico",
  "New York",
  "North Carolina",
  "North Dakota",
  "Ohio",
  "Oklahoma",
  "Oregon",
  "Pennsylvania",
  "Rhode Island",
  "South Carolina",
  "South Dakota",
  "Tennessee",
  "Texas",
  "Utah",
  "Vermont",
  "Virginia",
  "Washington",
  "West Virginia",
  "Wisconsin",
  "Wyoming",
] as const;

export const COUNTRY_OPTIONS = [
  "United States",
  "Canada",
  "Mexico",
  "Brazil",
  "United Kingdom",
  "Ireland",
  "Germany",
  "France",
  "Spain",
  "Italy",
  "Netherlands",
  "Switzerland",
  "Nigeria",
  "Kenya",
  "South Africa",
  "India",
  "Pakistan",
  "Philippines",
  "Singapore",
  "Australia",
  "New Zealand",
  "South Korea",
  "Japan",
  "Thailand",
  "Indonesia",
  "Argentina",
  "Chile",
  "Colombia",
  "Peru",
  "Ukraine",
] as const;

export const ENTITY_TYPES = [
  "501(c)(3)",
  "501(c)(4)",
  "Church",
  "Fiscal sponsee",
  "Other",
] as const;

export const PRIMARY_FOCUS_OPTIONS = [
  "Church planting",
  "Discipleship",
  "Evangelism",
  "Education",
  "Relief & development",
  "Theological training",
  "Media & publishing",
  "Missionary Sending and Support",
  "Other",
] as const;

export const GEOGRAPHIC_SCOPE_OPTIONS = [
  "Local",
  "Regional",
  "National",
  "International",
  "Multi-national",
] as const;

export const THEOLOGICAL_EDUCATION_OPTIONS = [
  "No formal training",
  "Certificate",
  "Bachelor's",
  "Master's non-div",
  "MDiv",
  "ThM",
  "DMin",
  "PhD",
] as const;

export const ORDINATION_STATUS_OPTIONS = [
  "Ordained",
  // Licensed is not ordained: a licensing body authorizes the leader to
  // minister without ordination. Kept distinct so neither answer is forced.
  "Licensed",
  "Not ordained",
  "N/A",
] as const;

export const BOARD_COMPENSATED_OPTIONS = [
  "None compensated",
  "Chair only",
  "All members",
  "Some members",
] as const;

export const DENOMINATION_OPTIONS = [
  "Non-denominational",
  "Southern Baptist",
  "PCA",
  "Acts 29",
  "EFCA",
  "Anglican",
  "Methodist",
  "Pentecostal",
  "Catholic",
  "Other",
  "None",
] as const;

export const SCRIPTURE_POSITION_OPTIONS = [
  "Inerrant",
  "Infallible",
  "Authoritative but not inerrant",
  "Other",
] as const;

export const GOSPEL_CLARITY_OPTIONS = [
  "Faith alone in Christ alone",
  "Faith plus works",
  "Unclear in our materials",
  "Other",
] as const;

export const BAPTISM_POSITION_OPTIONS = [
  "Believer baptism only",
  "Infant baptism",
  "Dual practice",
  "Not a focus",
] as const;

export const ANNUAL_REVENUE_RANGE_OPTIONS = [
  "Under $100K",
  "$100K–$500K",
  "$500K–$1M",
  "$1M–$5M",
  "Over $5M",
] as const;

export const FUNDING_SOURCE_OPTIONS = [
  "Individual donors",
  "Church partners",
  "Foundations",
  "Government grants",
  "Earned revenue",
] as const;

export const FILES_990_OPTIONS = [
  "Yes",
  "990-N (e-Postcard)",
  "No",
  "Exempt",
] as const;

export const FILES_990_HELP =
  "Small organizations file Form 990-N, the e-Postcard. Churches are generally exempt from filing.";

export const ANNUAL_REACH_LABEL = "Unique people reached in the last 12 months";

export const ANNUAL_REACH_HELP =
  "Count each person once, however many times you met them. Count conversations, gatherings or visits in the next question.";

export const ANNUAL_INTERACTIONS_LABEL =
  "Ministry interactions in the same 12 months (optional)";

export const ANNUAL_INTERACTIONS_HELP =
  "For example conversations, gatherings or visits. One person can account for many.";

export const HAS_REFERENCES_LABEL = "Can you provide three references?";

/**
 * SAVE had no written reference requirements before December 2026; this is
 * the first statement of them.
 */
export const HAS_REFERENCES_HELP =
  "SAVE asks for three references who know your ministry's leadership and work first-hand, at least one from outside your organization, such as a partner church or ministry leader. Your leaders' family members and your own staff or board members cannot serve as references. SAVE contacts references only after you submit the Complete Application.";

export const AUDIT_LEVEL_OPTIONS = [
  "CPA audit",
  "Review only",
  "Compilation only",
  "No audit",
] as const;

/** The referral option that asks the ministry to describe its answer. */
export const REFERRAL_SOURCE_OTHER = "Other";

/** The longest "Other — please describe" answer accepted at submission. */
export const REFERRAL_SOURCE_OTHER_MAX_LENGTH = 500;

export const REFERRAL_SOURCE_OPTIONS = [
  "Referral from ministry",
  "Donor referral",
  "Social media",
  "Conference",
  "Other",
] as const;

/**
 * A number the ministry must enter. Blank and null stay unanswered rather than
 * coercing to 0, which would read as an answer.
 */
function entered<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) => (value === null || value === "" ? undefined : value),
    schema,
  );
}

/**
 * A Yes or No the ministry must give on purpose. An unanswered question is
 * never read as either answer: it fails with the question's own message.
 */
function yesNo(message: string) {
  return z.boolean({ error: message });
}
const optionalUrl = z
  .string()
  .trim()
  .optional()
  .transform((value) => value ?? "")
  .refine((value) => !value || isWebUrl(value), {
    message: "Enter a valid URL.",
  });

export const organizationIdentitySchema = z.object({
  countries: z.array(z.enum(COUNTRY_OPTIONS)).default([]),
  dba_name: z.string().trim().optional(),
  ein: z.string().regex(/^\d{2}-\d{7}$/, "Use EIN format XX-XXXXXXX."),
  entity_type: z.enum(ENTITY_TYPES, {
    error: "Select an entity type.",
  }),
  geographic_scope: z.enum(GEOGRAPHIC_SCOPE_OPTIONS, {
    error: "Select a geographic scope.",
  }),
  legal_name: z.string().min(2, "Legal name is required."),
  primary_focus: z
    .array(z.enum(PRIMARY_FOCUS_OPTIONS))
    .min(1, "Select at least one focus area."),
  state_of_incorporation: z.enum(US_STATES, {
    error: "Select a state of incorporation.",
  }),
  website_url: optionalUrl,
  year_founded: entered(
    z.coerce
      .number({ error: "Enter a valid 4-digit year." })
      .int()
      .min(1000, "Enter a valid 4-digit year.")
      .max(new Date().getFullYear(), "Year cannot be in the future."),
  ),
});

export const leadershipSchema = z.object({
  board_compensated: z.enum(BOARD_COMPENSATED_OPTIONS, {
    error: "Select a board compensation option.",
  }),
  board_size: entered(
    z.coerce
      .number({ error: "Enter board size." })
      .int()
      .min(1, "Board size must be at least 1."),
  ),
  lead_name: z.string().min(2, "Lead name is required."),
  licensing_body: z.string().trim().optional(),
  ordaining_body: z.string().trim().optional(),
  ordination_status: z.enum(ORDINATION_STATUS_OPTIONS, {
    error: "Select ordination status.",
  }),
  theological_education: z.enum(THEOLOGICAL_EDUCATION_OPTIONS, {
    error: "Select theological education.",
  }),
  years_in_role: entered(
    z.coerce
      .number({ error: "Enter years in role." })
      .int()
      .min(0, "Years in role cannot be negative."),
  ),
});

export const theologicalFoundationSchema = z.object({
  baptism_position: z.enum(BAPTISM_POSITION_OPTIONS, {
    error: "Select a baptism position.",
  }),
  denomination: z.enum(DENOMINATION_OPTIONS, {
    error: "Select a denomination.",
  }),
  doctrinal_statement_public: yesNo(
    "Say whether your doctrinal statement is public.",
  ),
  doctrinal_statement_url: optionalUrl,
  gospel_clarity: z.enum(GOSPEL_CLARITY_OPTIONS, {
    error: "Select gospel clarity.",
  }),
  scripture_position: z.enum(SCRIPTURE_POSITION_OPTIONS, {
    error: "Select a scripture position.",
  }),
});

export const financialsSchema = z.object({
  annual_revenue_range: z.enum(ANNUAL_REVENUE_RANGE_OPTIONS, {
    error: "Select annual revenue range.",
  }),
  audit_level: z.enum(AUDIT_LEVEL_OPTIONS, {
    error: "Select an audit level.",
  }),
  board_approved_budget: yesNo(
    "Say whether your board approved this year's budget.",
  ),
  files_990: z.enum(FILES_990_OPTIONS, {
    error: "Select 990 filing status.",
  }),
  funding_sources: z
    .array(z.enum(FUNDING_SOURCE_OPTIONS))
    .min(1, "Select at least one funding source."),
});

export const fruitAndReachSchema = z.object({
  annual_reach: entered(
    z.coerce
      .number({ error: "Enter annual reach." })
      .int()
      .min(0, "Annual reach cannot be negative."),
  ),
  annual_interactions: z.preprocess(
    (value) =>
      value === null ||
      value === "" ||
      (typeof value === "number" && Number.isNaN(value))
        ? undefined
        : value,
    z.coerce
      .number({ error: "Enter a whole number, or leave this empty." })
      .int("Enter a whole number, or leave this empty.")
      .min(0, "Interactions cannot be negative.")
      .optional(),
  ),
  has_references: yesNo("Say whether you can provide references."),
  key_metric: z
    .string()
    .min(3, "Provide a key metric.")
    .max(150, "Keep this under 150 characters."),
  media_presence_url: optionalUrl,
});

export const discernmentSchema = z.object({
  attestation_complete: z.boolean().refine((value) => value, {
    message: "You must confirm the information is accurate.",
  }),
  attestation_research: z.boolean().refine((value) => value, {
    message:
      "You must acknowledge that SAVE will conduct research and contact references.",
  }),
  financial_investigation: yesNo(RISK_QUESTIONS[2].missing),
  financial_investigation_details: z.string().trim().optional(),
  funding_rationale: z
    .string()
    .min(10, "Explain your funding rationale.")
    .max(500, "Keep this under 500 characters."),
  legal_action: yesNo(RISK_QUESTIONS[0].missing),
  legal_action_details: z.string().trim().optional(),
  moral_failure: yesNo(RISK_QUESTIONS[1].missing),
  moral_failure_details: z.string().trim().optional(),
  referral_source: z.enum(REFERRAL_SOURCE_OPTIONS, {
    error: "Select a referral source.",
  }),
  // Asked only when the referral source is "Other"; stored in raw_data.
  referral_source_other: z.string().trim().optional(),
  // Offered only when a draft holds answers to the earlier, undated wording.
  // Left unticked, they stay earlier answers and the Complete Application asks
  // again: see lib/risk-disclosures.ts.
  risk_answers_confirmed: z.boolean().optional(),
});

/** A Yes needs an explanation (M-4). */
function refineRiskAnswers(
  values: Record<string, unknown>,
  context: z.RefinementCtx,
) {
  for (const issue of riskAnswerIssues(values, { required: false })) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: issue.message,
      path: [issue.field],
    });
  }
}

/**
 * The "Other — please describe" answer: required, and kept to a sensible
 * length, only when the ministry chose "Other". Any other referral source
 * ignores it (and it is not saved).
 */
function refineReferralSourceOther(
  values: { referral_source?: string; referral_source_other?: string },
  context: z.RefinementCtx,
) {
  if (values.referral_source !== REFERRAL_SOURCE_OTHER) {
    return;
  }

  const description = values.referral_source_other?.trim() ?? "";

  if (description.length < 2) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Describe how you heard about SAVE.",
      path: ["referral_source_other"],
    });
  } else if (description.length > REFERRAL_SOURCE_OTHER_MAX_LENGTH) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Keep this under ${REFERRAL_SOURCE_OTHER_MAX_LENGTH} characters.`,
      path: ["referral_source_other"],
    });
  }
}

export const inquiryFormSchema = organizationIdentitySchema
  .merge(leadershipSchema)
  .merge(theologicalFoundationSchema)
  .merge(financialsSchema)
  .merge(fruitAndReachSchema)
  .merge(discernmentSchema)
  .superRefine((values, context) => {
    if (
      (values.geographic_scope === "International" ||
        values.geographic_scope === "Multi-national") &&
      values.countries.length === 0
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["countries"],
        message: "Select at least one country.",
      });
    }

    if (
      values.ordination_status === "Ordained" &&
      (!values.ordaining_body || values.ordaining_body.trim().length < 2)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ordaining_body"],
        message: "Enter the ordaining body.",
      });
    }

    if (
      values.ordination_status === "Licensed" &&
      (!values.licensing_body || values.licensing_body.trim().length < 2)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["licensing_body"],
        message: "Enter the licensing body.",
      });
    }

    refineReferralSourceOther(values, context);
    refineRiskAnswers(values, context);

    if (
      values.doctrinal_statement_public &&
      (!values.doctrinal_statement_url ||
        values.doctrinal_statement_url.length < 4)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["doctrinal_statement_url"],
        message: "Enter your doctrinal statement URL.",
      });
    }
  });

export type InquiryFormValues = z.infer<typeof inquiryFormSchema>;

/**
 * What a new inquiry starts with: empty text and empty lists, nothing else.
 *
 * Doctrinal, compliance, governance and risk answers have no default. The form
 * once pre-selected the most favourable option for each ("Faith alone in Christ
 * alone", "Files 990: Yes", "No" to every risk question), so a ministry could
 * submit positions it never chose. Every one of them is now a deliberate
 * selection, and an unanswered question fails validation instead of passing
 * as a favourable answer.
 */
export const inquiryDefaultValues: Partial<InquiryFormValues> = {
  attestation_complete: false,
  attestation_research: false,
  countries: [],
  dba_name: "",
  doctrinal_statement_url: "",
  ein: "",
  financial_investigation_details: "",
  funding_rationale: "",
  funding_sources: [],
  key_metric: "",
  lead_name: "",
  legal_action_details: "",
  legal_name: "",
  media_presence_url: "",
  moral_failure_details: "",
  licensing_body: "",
  ordaining_body: "",
  primary_focus: [],
  referral_source_other: "",
  website_url: "",
};

/**
 * The answers the form pre-selected until explicit selection was required
 * (December 2026). An inquiry saved before then that holds one of these values
 * may hold it because the ministry chose it, or because it never changed the
 * default: the record alone cannot say which. Staff are told, and the answer is
 * left exactly as submitted.
 */
export const RETIRED_INQUIRY_DEFAULTS = {
  annual_reach: 0,
  annual_revenue_range: "Under $100K",
  audit_level: "No audit",
  baptism_position: "Believer baptism only",
  board_approved_budget: false,
  board_compensated: "None compensated",
  board_size: 1,
  denomination: "Non-denominational",
  doctrinal_statement_public: false,
  entity_type: "501(c)(3)",
  files_990: "Yes",
  financial_investigation: false,
  geographic_scope: "Local",
  gospel_clarity: "Faith alone in Christ alone",
  has_references: false,
  legal_action: false,
  moral_failure: false,
  ordination_status: "Not ordained",
  referral_source: "Referral from ministry",
  scripture_position: "Inerrant",
  state_of_incorporation: "Alabama",
  theological_education: "No formal training",
  years_in_role: 0,
} as const satisfies Partial<InquiryFormValues>;

/**
 * Marks an inquiry saved by the form that requires every answer to be chosen.
 * Its absence means the inquiry was saved before that requirement.
 */
export const EXPLICIT_ANSWERS_MARKER = "explicit-answers-v1";

export const inquiryStepTitles = [
  "Organization Identity",
  "Leadership",
  "Theological Foundation",
  "Financials",
  "Fruit & Reach",
  "Discernment & Submit",
] as const;

/**
 * The leadership step, with the body that ordained or licensed the leader
 * required at the step itself, not only at submission.
 */
const leadershipStepSchema = leadershipSchema.superRefine((values, context) => {
  if (
    values.ordination_status === "Ordained" &&
    (!values.ordaining_body || values.ordaining_body.trim().length < 2)
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Enter the ordaining body.",
      path: ["ordaining_body"],
    });
  }

  if (
    values.ordination_status === "Licensed" &&
    (!values.licensing_body || values.licensing_body.trim().length < 2)
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Enter the licensing body.",
      path: ["licensing_body"],
    });
  }
});

/**
 * The discernment step, with the "Other — please describe" answer required at
 * the step itself when the referral source is "Other".
 */
const discernmentStepSchema = discernmentSchema
  .superRefine(refineReferralSourceOther)
  .superRefine(refineRiskAnswers);

export const inquiryStepSchemas = [
  organizationIdentitySchema,
  leadershipStepSchema,
  theologicalFoundationSchema,
  financialsSchema,
  fruitAndReachSchema,
  discernmentStepSchema,
] as const;

export const inquiryStepFields = [
  [
    "legal_name",
    "dba_name",
    "ein",
    "year_founded",
    "state_of_incorporation",
    "entity_type",
    "primary_focus",
    "geographic_scope",
    "countries",
    "website_url",
  ],
  [
    "lead_name",
    "years_in_role",
    "theological_education",
    "ordination_status",
    "ordaining_body",
    "licensing_body",
    "board_size",
    "board_compensated",
  ],
  [
    "denomination",
    "doctrinal_statement_public",
    "doctrinal_statement_url",
    "scripture_position",
    "gospel_clarity",
    "baptism_position",
  ],
  [
    "annual_revenue_range",
    "funding_sources",
    "files_990",
    "audit_level",
    "board_approved_budget",
  ],
  [
    "annual_reach",
    "annual_interactions",
    "key_metric",
    "media_presence_url",
    "has_references",
  ],
  [
    "legal_action",
    "legal_action_details",
    "moral_failure",
    "moral_failure_details",
    "financial_investigation",
    "financial_investigation_details",
    "risk_answers_confirmed",
    "funding_rationale",
    "referral_source",
    "referral_source_other",
    "attestation_complete",
    "attestation_research",
  ],
] as const;

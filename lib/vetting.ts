import { z } from "zod";

import { riskAnswerIssues, toRawRecord } from "@/lib/risk-disclosures";

/**
 * A Yes or No the ministry must give on purpose. An unanswered question is
 * never read as either answer.
 */
const yesNoSchema = z.boolean({ error: "Choose Yes or No." });

/**
 * A whole number in a range, with one plain message for every way it can be
 * wrong (empty, not a number, a fraction, out of range), so the form never
 * shows a ministry Zod's own wording. Blank and null stay unanswered rather
 * than coercing to 0, which would read as an answer.
 */
function wholeNumber(message: string, min: number, max?: number) {
  const schema = z.coerce
    .number({ error: message })
    .int({ error: message })
    .min(min, { error: message });

  return z.preprocess(
    (value) => (value === null || value === "" ? undefined : value),
    max === undefined ? schema : schema.max(max, { error: message }),
  );
}

const RATING_MESSAGE = "Choose a rating from 1 to 5.";

/** Text the ministry may leave blank. */
function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters.`)
    .optional();
}

/**
 * Step 1. The inquiry answers are shown for the ministry to check; the inquiry
 * itself is never rewritten, so a change is noted here for the reviewer. The
 * `recent_*` risk answers are asked only when the inquiry answered them under
 * the earlier wording (`risk_reconfirmation_required`, which the server sets).
 */
export const confirmInquirySchema = z.object({
  inquiry_changes: optionalText(1500),
  inquiry_still_accurate: yesNoSchema,
  recent_financial_investigation: yesNoSchema.optional(),
  recent_financial_investigation_details: z.string().optional(),
  recent_legal_action: yesNoSchema.optional(),
  recent_legal_action_details: z.string().optional(),
  recent_moral_failure: yesNoSchema.optional(),
  recent_moral_failure_details: z.string().optional(),
  risk_reconfirmation_required: z.boolean().optional(),
});

export const ECFA_STATUS_OPTIONS = [
  { label: "Current member", value: "current" },
  { label: "Former member", value: "former" },
  { label: "Never a member", value: "never" },
] as const;

export type EcfaStatus = (typeof ECFA_STATUS_OPTIONS)[number]["value"];

/**
 * The stored ECFA answer as the three-way choice. An earlier Yes is a current
 * member. An earlier No could be a former member or one who never joined, so
 * it is left for the ministry to choose rather than read as "never".
 */
export function readEcfaStatus(
  raw: Record<string, unknown>,
): EcfaStatus | undefined {
  const stored = ECFA_STATUS_OPTIONS.find(
    (option) => option.value === raw.ecfa_status,
  );

  return stored?.value ?? (raw.ecfa_member === true ? "current" : undefined);
}

export const leadershipCharacterSchema = z.object({
  board_confrontation_willingness: wholeNumber(RATING_MESSAGE, 1, 5),
  compensation_set_by_board: yesNoSchema,
  decision_making_model: z.enum(
    [
      "Lead pastor unilaterally",
      "Lead pastor with staff input",
      "Board approval required",
      "Congregational vote",
      "Elder plurality",
    ],
    { error: "Select a decision-making model." },
  ),
  leader_accountability: z.enum(
    ["Yes, formal structure", "Yes, informal", "No"],
    { error: "Select an accountability structure." },
  ),
  leader_conversion_narrative: z
    .string()
    .min(20, "Describe the lead leader's call to ministry.")
    .max(750, "Keep this under 750 characters."),
  leader_marital_status: z.enum(
    [
      "Married and stable",
      "Single",
      "Widowed",
      "Divorced, prior to ministry",
      "Divorced, during ministry",
    ],
    { error: "Select marital status." },
  ),
  leadership_conflict_notes: z
    .string()
    .min(4, "Describe the leadership conflict history.")
    .max(750, "Keep this under 750 characters."),
});

export const doctrinalDepthSchema = z.object({
  doctrinal_affirmation_required: yesNoSchema,
  gospel_presentation: z
    .string()
    .min(20, "Describe the gospel presentation.")
    .max(500, "Keep this under 500 characters."),
  marriage_sexuality_public: yesNoSchema,
  marriage_sexuality_url: z.string().trim().optional(),
  syncretism_practice: z.enum(
    [
      "Never",
      "Occasionally for relational purposes",
      "Yes, as part of our model",
    ],
    { error: "Select a syncretism response." },
  ),
});

export const governanceSchema = z.object({
  annual_ed_review: yesNoSchema,
  board_meeting_frequency: z.enum(
    ["Monthly", "Quarterly", "Semi-annually", "Annually", "Irregularly"],
    { error: "Select board meeting frequency." },
  ),
  board_turnover_notes: optionalText(500),
  conflict_of_interest_policy: yesNoSchema,
  family_on_board: yesNoSchema,
  family_on_board_relationship: z.string().trim().optional(),
  independent_board_count: wholeNumber(
    "Enter the number of independent board members as a whole number, 0 or more.",
    0,
  ),
  whistleblower_policy: yesNoSchema,
});

export const financialStewardshipSchema = z.object({
  deficit_explanation: z.string().trim().optional(),
  overhead_expense_pct: wholeNumber(
    "Enter overhead as a whole-number percentage from 0 to 100.",
    0,
    100,
  ),
  program_expense_pct: wholeNumber(
    "Enter program expenses as a whole-number percentage from 0 to 100.",
    0,
    100,
  ),
  recent_deficit: yesNoSchema,
  reserve_fund_level: z.enum(
    [
      "No reserve fund",
      "Less than 3 months operating",
      "3–6 months",
      "6–12 months",
      "Over 12 months",
    ],
    { error: "Select reserve fund level." },
  ),
  restricted_funds_misused: yesNoSchema,
  restricted_funds_tracked: yesNoSchema,
});

export const fruitStrategySchema = z.object({
  case_study_1: optionalText(1000),
  case_study_consent: z.boolean().optional(),
  fruit_self_score: wholeNumber(RATING_MESSAGE, 1, 5),
  funding_impact: z
    .string()
    .min(20, "Describe the funding impact.")
    .max(500, "Keep this under 500 characters."),
  primary_output_count: wholeNumber(
    "Enter the primary output count as a whole number, 0 or more.",
    0,
  ),
  primary_output_unit: z.string().min(2, "Describe the primary output unit."),
  spiritual_measurement_method: z
    .string()
    .min(20, "Describe how you measure spiritual transformation.")
    .max(500, "Keep this under 500 characters."),
  // Part of the theory of change question; the scored answer stays its own.
  strategy_description: optionalText(750),
  theory_of_change: z
    .string()
    .min(20, "Describe your theory of change.")
    .max(750, "Keep this under 750 characters."),
  third_party_evaluation: yesNoSchema,
});

export const externalRelationshipsSchema = z.object({
  ecfa_body: z.string().trim().optional(),
  // Asked only of current and former members: see the cross-field rule below.
  ecfa_lapsed: yesNoSchema.optional(),
  ecfa_status: z.enum(["current", "former", "never"], {
    error: "Say whether you are a current member, a former member or neither.",
  }),
  negative_press: yesNoSchema,
  negative_press_notes: z.string().trim().optional(),
  partner_1_contact: z.string().trim().optional(),
  partner_1_name: z.string().trim().optional(),
  partner_1_pastor: z.string().trim().optional(),
  partner_2_contact: z.string().trim().optional(),
  partner_2_name: z.string().trim().optional(),
  partner_2_pastor: z.string().trim().optional(),
  ref_1_email: z.string().email("Reference 1 email must be valid."),
  ref_1_name: z.string().min(2, "Reference 1 name is required."),
  ref_1_relationship: z
    .string()
    .min(2, "Reference 1 relationship is required."),
  ref_1_role: z.string().min(2, "Reference 1 role is required."),
  ref_2_email: z.string().email("Reference 2 email must be valid."),
  ref_2_name: z.string().min(2, "Reference 2 name is required."),
  ref_2_relationship: z
    .string()
    .min(2, "Reference 2 relationship is required."),
  ref_2_role: z.string().min(2, "Reference 2 role is required."),
  ref_3_email: z.string().email("Reference 3 email must be valid."),
  ref_3_name: z.string().min(2, "Reference 3 name is required."),
  ref_3_relationship: z
    .string()
    .min(2, "Reference 3 relationship is required."),
  ref_3_role: z.string().min(2, "Reference 3 role is required."),
});

export const documentsAttestationSchema = z.object({
  attestation_complete: z.boolean().refine((value) => value, {
    message: "You must confirm the information is accurate.",
  }),
  attestation_research: z.boolean().refine((value) => value, {
    message:
      "You must authorize SAVE to contact references and conduct research.",
  }),
  signed_at: z.string().min(1, "Signing date is required."),
  signatory_name: z.string().min(2, "Signatory name is required."),
  signatory_title: z.string().min(2, "Signatory title is required."),
});

/** One problem with one Complete Application answer. */
export type VettingFieldError = {
  field: keyof VettingFormValues;
  message: string;
};

type VettingAnswers = Partial<Record<keyof VettingFormValues, unknown>>;

function isBlank(value: unknown) {
  return typeof value !== "string" || value.trim() === "";
}

/**
 * The rules that join two answers on the same step ("if yes, explain").
 * They used to live only in the full schema, so a step's Next accepted an
 * answer that Submit later refused, with one message and no field. Both the
 * full schema and each step check them here.
 */
export function vettingCrossFieldIssues(
  values: VettingAnswers,
): VettingFieldError[] {
  const issues: VettingFieldError[] = [];
  const program = Number(values.program_expense_pct);
  const overhead = Number(values.overhead_expense_pct);

  if (program + overhead > 100) {
    issues.push({
      field: "overhead_expense_pct",
      message: "Program and overhead percentages must sum to 100 or less.",
    });
  }

  if (
    values.marriage_sexuality_public === true &&
    (isBlank(values.marriage_sexuality_url) ||
      !z.string().url().safeParse(values.marriage_sexuality_url).success)
  ) {
    issues.push({
      field: "marriage_sexuality_url",
      message: "Enter a valid URL.",
    });
  }

  if (
    values.family_on_board === true &&
    isBlank(values.family_on_board_relationship)
  ) {
    issues.push({
      field: "family_on_board_relationship",
      message: "Describe the family relationship on the board.",
    });
  }

  if (values.recent_deficit === true && isBlank(values.deficit_explanation)) {
    issues.push({
      field: "deficit_explanation",
      message: "Explain the deficit.",
    });
  }

  if (values.negative_press === true && isBlank(values.negative_press_notes)) {
    issues.push({
      field: "negative_press_notes",
      message: "Describe the negative press.",
    });
  }

  const ecfaMemberEver =
    values.ecfa_status === "current" || values.ecfa_status === "former";

  if (ecfaMemberEver && isBlank(values.ecfa_body)) {
    issues.push({
      field: "ecfa_body",
      message: "Specify the accountability body.",
    });
  }

  if (ecfaMemberEver && typeof values.ecfa_lapsed !== "boolean") {
    issues.push({
      field: "ecfa_lapsed",
      message: "Say whether your membership has ever lapsed or been revoked.",
    });
  }

  if (!isBlank(values.case_study_1) && values.case_study_consent !== true) {
    issues.push({
      field: "case_study_consent",
      message: "Confirm that you have permission to share this story.",
    });
  }

  if (
    values.inquiry_still_accurate === false &&
    isBlank(values.inquiry_changes)
  ) {
    issues.push({
      field: "inquiry_changes",
      message: "Say what has changed since your inquiry.",
    });
  }

  if (values.risk_reconfirmation_required === true) {
    issues.push(
      ...(riskAnswerIssues(values, {
        prefix: "recent_",
        required: true,
      }) as VettingFieldError[]),
    );
  }

  return issues;
}

export const vettingFormSchema = confirmInquirySchema
  .merge(leadershipCharacterSchema)
  .merge(doctrinalDepthSchema)
  .merge(governanceSchema)
  .merge(financialStewardshipSchema)
  .merge(fruitStrategySchema)
  .merge(externalRelationshipsSchema)
  .merge(documentsAttestationSchema)
  .superRefine((values, context) => {
    for (const issue of vettingCrossFieldIssues(values)) {
      context.addIssue({
        code: "custom",
        message: issue.message,
        path: [issue.field],
      });
    }
  });

export type VettingFormValues = z.infer<typeof vettingFormSchema>;

/**
 * What a new Complete Application starts with: empty text, unticked
 * attestations and today's date for signing, nothing else.
 *
 * Personal, doctrinal, governance, financial, risk and self-assessment answers
 * have no default. The form once pre-selected one for each ("Married and
 * stable", "Board approval required", a 3 on every self-rating, "No" to every
 * risk question), so a ministry could submit positions it never chose. Each is
 * now a deliberate selection, and an unanswered question fails validation.
 */
export const vettingDefaultValues: Partial<VettingFormValues> = {
  attestation_complete: false,
  attestation_research: false,
  board_turnover_notes: "",
  case_study_1: "",
  deficit_explanation: "",
  ecfa_body: "",
  family_on_board_relationship: "",
  funding_impact: "",
  gospel_presentation: "",
  inquiry_changes: "",
  leader_conversion_narrative: "",
  leadership_conflict_notes: "",
  marriage_sexuality_url: "",
  negative_press_notes: "",
  partner_1_contact: "",
  partner_1_name: "",
  partner_1_pastor: "",
  partner_2_contact: "",
  partner_2_name: "",
  partner_2_pastor: "",
  primary_output_unit: "",
  recent_financial_investigation_details: "",
  recent_legal_action_details: "",
  recent_moral_failure_details: "",
  ref_1_email: "",
  ref_1_name: "",
  ref_1_relationship: "",
  ref_1_role: "",
  ref_2_email: "",
  ref_2_name: "",
  ref_2_relationship: "",
  ref_2_role: "",
  ref_3_email: "",
  ref_3_name: "",
  ref_3_relationship: "",
  ref_3_role: "",
  signed_at: new Date().toISOString().slice(0, 10),
  signatory_name: "",
  signatory_title: "",
  spiritual_measurement_method: "",
  strategy_description: "",
  theory_of_change: "",
};

/**
 * The answers the form pre-selected until explicit selection was required
 * (December 2026). A Complete Application saved before then that holds one of
 * these values may hold it because the ministry chose it, or because it never
 * changed the default: the record alone cannot say which. Staff are told, and
 * the answer is left exactly as submitted.
 */
export const RETIRED_VETTING_DEFAULTS = {
  annual_ed_review: false,
  board_confrontation_willingness: 3,
  board_meeting_frequency: "Quarterly",
  board_turnover_notes: "None.",
  compensation_set_by_board: false,
  conflict_of_interest_policy: false,
  crypto_policy: false,
  decision_making_model: "Board approval required",
  doctrinal_affirmation_required: false,
  doctrinal_clarity_self_score: 3,
  ecfa_lapsed: false,
  ecfa_member: false,
  exec_salary_benchmark: "Unknown",
  family_on_board: false,
  fruit_self_score: 3,
  independent_board_count: 0,
  leader_accountability: "Yes, formal structure",
  leader_marital_status: "Married and stable",
  leadership_conflict_notes: "None.",
  marriage_sexuality_public: false,
  negative_press: false,
  overhead_expense_pct: 0,
  primary_output_count: 0,
  program_expense_pct: 0,
  recent_deficit: false,
  reserve_fund_level: "No reserve fund",
  restricted_funds_misused: false,
  restricted_funds_tracked: false,
  strategic_clarity_self_score: 3,
  syncretism_practice: "Never",
  third_party_evaluation: false,
  whistleblower_policy: false,
} as const;

/**
 * Marks a Complete Application saved by the form that requires every answer to
 * be chosen. Its absence means it was saved before that requirement.
 */
export const VETTING_EXPLICIT_ANSWERS_MARKER = "explicit-answers-v1";

/** Records which version of the Complete Application was answered (M-8). */
export const APPLICATION_FORM_VERSION = "2027-shorter-v1";

/**
 * Questions the shorter form no longer asks. Their answers stay in the record
 * exactly as given and are shown to staff and to the ministry that gave them.
 * `exec_salary_benchmark` has its own column; the rest live in `raw_data`.
 */
export const RETIRED_VETTING_QUESTIONS = [
  "doctrinal_clarity_self_score",
  "exec_salary_benchmark",
  "crypto_policy",
  "three_year_plan",
  "funding_reduction_response",
  "strategic_clarity_self_score",
] as const;

/**
 * The answers to save, over the ones already stored. Anything this form does
 * not hold a value for, such as a question it no longer asks, keeps its stored
 * answer: a save never erases one.
 */
export function mergeStoredAnswers(
  stored: unknown,
  next: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...toRawRecord(stored),
    ...Object.fromEntries(
      Object.entries(next).filter(([, value]) => value !== undefined),
    ),
  };
}

export const vettingStepTitles = [
  "Confirm Your Inquiry",
  "Leadership Character",
  "Doctrinal Depth",
  "Governance",
  "Financial Stewardship",
  "Fruit & Strategy",
  "External Relationships",
  "Documents & Attestation",
] as const;

export const vettingStepSchemas = [
  confirmInquirySchema,
  leadershipCharacterSchema,
  doctrinalDepthSchema,
  governanceSchema,
  financialStewardshipSchema,
  fruitStrategySchema,
  externalRelationshipsSchema,
  documentsAttestationSchema,
] as const;

export const vettingStepFields = [
  [
    "inquiry_still_accurate",
    "inquiry_changes",
    "risk_reconfirmation_required",
    "recent_legal_action",
    "recent_legal_action_details",
    "recent_moral_failure",
    "recent_moral_failure_details",
    "recent_financial_investigation",
    "recent_financial_investigation_details",
  ],
  [
    "leader_conversion_narrative",
    "leader_marital_status",
    "leader_accountability",
    "decision_making_model",
    "compensation_set_by_board",
    "leadership_conflict_notes",
    "board_confrontation_willingness",
  ],
  [
    "doctrinal_affirmation_required",
    "gospel_presentation",
    "syncretism_practice",
    "marriage_sexuality_public",
    "marriage_sexuality_url",
  ],
  [
    "independent_board_count",
    "board_meeting_frequency",
    "conflict_of_interest_policy",
    "whistleblower_policy",
    "annual_ed_review",
    "family_on_board",
    "family_on_board_relationship",
    "board_turnover_notes",
  ],
  [
    "program_expense_pct",
    "overhead_expense_pct",
    "reserve_fund_level",
    "recent_deficit",
    "deficit_explanation",
    "restricted_funds_tracked",
    "restricted_funds_misused",
  ],
  [
    "primary_output_count",
    "primary_output_unit",
    "theory_of_change",
    "strategy_description",
    "spiritual_measurement_method",
    "case_study_1",
    "case_study_consent",
    "third_party_evaluation",
    "fruit_self_score",
    "funding_impact",
  ],
  [
    "ref_1_name",
    "ref_1_role",
    "ref_1_email",
    "ref_1_relationship",
    "ref_2_name",
    "ref_2_role",
    "ref_2_email",
    "ref_2_relationship",
    "ref_3_name",
    "ref_3_role",
    "ref_3_email",
    "ref_3_relationship",
    "partner_1_name",
    "partner_1_pastor",
    "partner_1_contact",
    "partner_2_name",
    "partner_2_pastor",
    "partner_2_contact",
    "negative_press",
    "negative_press_notes",
    "ecfa_status",
    "ecfa_body",
    "ecfa_lapsed",
  ],
  [
    "attestation_complete",
    "attestation_research",
    "signatory_name",
    "signatory_title",
    "signed_at",
  ],
] as const satisfies readonly (readonly (keyof VettingFormValues)[])[];

/**
 * Every problem on one step of the Complete Application, in the order the
 * step asks its questions: the step's own schema, then the rules that join
 * two of its answers. One message per field.
 */
export function validateVettingStep(
  step: number,
  values: VettingAnswers,
): VettingFieldError[] {
  const fields: readonly (keyof VettingFormValues)[] =
    vettingStepFields[step] ?? [];
  const schema = vettingStepSchemas[step];

  if (!schema) {
    return [];
  }

  const stepValues = Object.fromEntries(
    fields.map((field) => [field, values[field]]),
  ) as VettingAnswers;
  const result = schema.safeParse(stepValues);
  const found = new Map<keyof VettingFormValues, string>();

  if (!result.success) {
    for (const issue of result.error.issues) {
      const field = issue.path[0] as keyof VettingFormValues;

      if (fields.includes(field) && !found.has(field)) {
        found.set(field, issue.message);
      }
    }
  }

  const checked = (result.success ? result.data : stepValues) as VettingAnswers;

  for (const issue of vettingCrossFieldIssues(checked)) {
    if (fields.includes(issue.field) && !found.has(issue.field)) {
      found.set(issue.field, issue.message);
    }
  }

  return fields
    .filter((field) => found.has(field))
    .map((field) => ({ field, message: found.get(field)! }));
}

export const vettingDocumentTypes = [
  "form_990",
  "audit_review",
  "budget",
  "bylaws",
  "board_minutes",
  "doctrinal_statement",
  "conflict_of_interest_policy",
  "whistleblower_policy",
  "third_party_evaluation",
  "compensation_analysis",
  "strategic_plan",
  "gift_acceptance_policy",
] as const;

export type VettingDocumentType = (typeof vettingDocumentTypes)[number];

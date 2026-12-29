import { RISK_QUESTIONS } from "@/lib/risk-disclosures";
import type { Database } from "@/lib/supabase/types";
import {
  ECFA_STATUS_OPTIONS,
  RETIRED_VETTING_DEFAULTS,
  VETTING_EXPLICIT_ANSWERS_MARKER,
} from "@/lib/vetting";

/**
 * Projects the ministry's submitted Complete Application into the sections it
 * was completed in, for read-only review by SAVE staff. Answers to questions
 * the shorter form no longer asks stay readable in a section of their own.
 *
 * This is ministry-submitted evidence and nothing else. No score, no risk
 * interpretation, no AI synthesis and no reviewer judgement enters this
 * projection — a reviewer reading it is reading what the ministry said.
 *
 * Two storage details are hidden from the reviewer:
 *
 * 1. Persistence shortens some stored values ("Yes formal", "No reserve"),
 *    so they are translated back to the wording the ministry actually chose.
 * 2. Many answers live in `raw_data` rather than their own column. Which side
 *    a value came from is an implementation detail and never surfaces.
 */

type VettingRow = Database["public"]["Tables"]["vetting_responses"]["Row"];

export type VettingSectionRow = {
  /** True for free-text answers, which read better as prose than as a value. */
  narrative?: boolean;
  label: string;
  value: string;
};

/** Holds answers to questions the shorter form no longer asks. */
export const EARLIER_FORM_SECTION = "Answers from the earlier form";

export type VettingSection = {
  rows: VettingSectionRow[];
  title: string;
};

/** The minimal query shape needed to read one application's responses. */
export type VettingQueryBuilder = {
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
 * Reads one ministry's Complete Application, always filtered to a single
 * application, so no caller can fetch or render another organisation's
 * responses against this assessment.
 */
export function selectVettingForApplication(
  from: (table: string) => VettingQueryBuilder,
  applicationId: string,
) {
  return from("vetting_responses")
    .select("*")
    .eq("application_id", applicationId)
    .maybeSingle();
}

function text(value: unknown): string | undefined {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed.length > 0 ? trimmed : undefined;
}

function yesNo(value: unknown): string | undefined {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return undefined;
}

function confirmed(value: unknown): string | undefined {
  if (value === true) return "Confirmed";
  if (value === false) return "Not confirmed";
  return undefined;
}

function count(value: unknown): string | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString("en-US")
    : undefined;
}

function scale(value: unknown): string | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? `${value} of 5`
    : undefined;
}

function percent(value: unknown): string | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? `${value}%`
    : undefined;
}

function rawRecord(raw: VettingRow["raw_data"]): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

/** Persisted shorthand is shown as the option the ministry actually chose. */
const STORED_VALUE_LABELS: Record<string, string> = {
  "Divorced during ministry": "Divorced, during ministry",
  "Divorced prior to ministry": "Divorced, prior to ministry",
  "Lead pastor with staff": "Lead pastor with staff input",
  "Less than 3 months": "Less than 3 months operating",
  "No reserve": "No reserve fund",
  "Significantly below": "Significantly below peer benchmark",
  "Yes formal": "Yes, formal structure",
  "Yes informal": "Yes, informal",
};

function choice(value: unknown): string | undefined {
  const resolved = text(value);
  if (!resolved) return undefined;
  return STORED_VALUE_LABELS[resolved] ?? resolved;
}

function row(
  label: string,
  value: string | undefined,
  options: { narrative?: boolean } = {},
): VettingSectionRow | null {
  if (!value) return null;
  return options.narrative
    ? { label, narrative: true, value }
    : { label, value };
}

function section(title: string, rows: Array<VettingSectionRow | null>) {
  return {
    rows: rows.filter((entry): entry is VettingSectionRow => entry !== null),
    title,
  };
}

/** A named reference or church partner, kept together as one entry. */
function contactRow(
  label: string,
  parts: Array<string | undefined>,
): VettingSectionRow | null {
  const present = parts.filter((part): part is string => Boolean(part));
  return present.length > 0 ? { label, value: present.join(" · ") } : null;
}

/** The moment the ministry submitted — not when the record was created. */
export function getVettingSubmittedAt(
  vetting: Pick<VettingRow, "submitted_at"> | null | undefined,
): string | null {
  return vetting?.submitted_at ?? null;
}

/** Current, former or never; an answer from before the three-way choice stays
 * the Yes or No it was, and says so. */
function ecfaMembership(raw: Record<string, unknown>): string | undefined {
  const status = ECFA_STATUS_OPTIONS.find(
    (option) => option.value === raw.ecfa_status,
  );

  if (status) return status.label;
  if (raw.ecfa_member === true) return "Yes (earlier wording)";
  if (raw.ecfa_member === false) {
    return "No (earlier wording: does not say former or never)";
  }

  return undefined;
}

/**
 * Answers to questions the shorter form no longer asks (M-7, M-8), exactly as
 * given. Empty for an application answered only on the shorter form.
 */
export function buildRetiredAnswers(
  vetting: VettingRow | null | undefined,
): VettingSectionRow[] {
  if (!vetting) {
    return [];
  }

  const raw = rawRecord(vetting.raw_data);

  return [
    row(
      "Doctrinal clarity self-score",
      scale(raw.doctrinal_clarity_self_score),
    ),
    row("Executive salary benchmarking", choice(vetting.exec_salary_benchmark)),
    row("Cryptocurrency policy", yesNo(raw.crypto_policy)),
    row("Three-year plan", text(raw.three_year_plan), { narrative: true }),
    row("If funding were reduced", text(raw.funding_reduction_response), {
      narrative: true,
    }),
    row(
      "Strategic clarity self-score",
      scale(raw.strategic_clarity_self_score),
    ),
  ].filter((entry): entry is VettingSectionRow => entry !== null);
}

export function buildVettingSections(
  vetting: VettingRow | null | undefined,
): VettingSection[] {
  if (!vetting) {
    return [];
  }

  const raw = rawRecord(vetting.raw_data);
  const marriageSexualityPublic = raw.marriage_sexuality_public;
  const familyOnBoard = vetting.family_on_board;
  const recentDeficit = vetting.recent_deficit;
  const negativePress = raw.negative_press;
  const ecfaStatus = raw.ecfa_status;
  const everEcfaMember =
    ecfaStatus === "current" ||
    ecfaStatus === "former" ||
    (!ecfaStatus && raw.ecfa_member === true);
  const retiredAnswers = buildRetiredAnswers(vetting);

  return [
    section("Confirm Your Inquiry", [
      row("Inquiry answers still accurate", yesNo(raw.inquiry_still_accurate)),
      raw.inquiry_still_accurate === false
        ? row("What has changed since the inquiry", text(raw.inquiry_changes), {
            narrative: true,
          })
        : null,
      // Asked only when the inquiry answered under the earlier wording.
      ...RISK_QUESTIONS.flatMap(({ detailsField, field, label }) => [
        row(`${label}, last five years`, yesNo(raw[`recent_${field}`])),
        raw[`recent_${field}`] === true
          ? row(`${label}: explanation`, text(raw[`recent_${detailsField}`]), {
              narrative: true,
            })
          : null,
      ]),
    ]),

    section("Leadership Character", [
      row("Call to ministry", text(vetting.leader_conversion_narrative), {
        narrative: true,
      }),
      row("Marital status", choice(vetting.leader_marital_status)),
      row("Accountability structure", choice(vetting.leader_accountability)),
      row("Decision-making model", choice(vetting.decision_making_model)),
      row(
        "Compensation set by the board",
        yesNo(vetting.compensation_set_by_board),
      ),
      row(
        "Leadership conflict history",
        text(vetting.leadership_conflict_notes),
        {
          narrative: true,
        },
      ),
      row(
        "Board confrontation willingness (leadership-reported)",
        scale(vetting.board_confrontation_willingness),
      ),
    ]),

    section("Doctrinal Depth", [
      row(
        "Staff doctrinal affirmation required",
        yesNo(raw.doctrinal_affirmation_required),
      ),
      row("Gospel presentation", text(raw.gospel_presentation), {
        narrative: true,
      }),
      row("Syncretism practice", choice(raw.syncretism_practice)),
      row(
        "Marriage and sexuality position public",
        yesNo(marriageSexualityPublic),
      ),
      // Conditional: only asked when the position is public.
      marriageSexualityPublic === true
        ? row(
            "Marriage and sexuality statement",
            text(raw.marriage_sexuality_url),
          )
        : null,
    ]),

    section("Governance", [
      row("Independent board members", count(vetting.independent_board_count)),
      row("Board meeting frequency", choice(vetting.board_meeting_frequency)),
      row(
        "Conflict-of-interest policy",
        yesNo(vetting.conflict_of_interest_policy),
      ),
      row("Whistleblower policy", yesNo(vetting.whistleblower_policy)),
      row("Annual executive review", yesNo(vetting.annual_ed_review)),
      row("Family members on the board", yesNo(familyOnBoard)),
      // Conditional: only asked when family serve on the board.
      familyOnBoard === true
        ? row("Family relationship", text(raw.family_on_board_relationship))
        : null,
      row("Board turnover", text(raw.board_turnover_notes), {
        narrative: true,
      }),
    ]),

    section("Financial Stewardship", [
      row("Program expenses", percent(vetting.program_expense_pct)),
      row("Overhead expenses", percent(vetting.overhead_expense_pct)),
      row("Reserve fund level", choice(vetting.reserve_fund_level)),
      row("Recent deficit", yesNo(recentDeficit)),
      // Conditional: only asked when a deficit was disclosed.
      recentDeficit === true
        ? row("Deficit explanation", text(raw.deficit_explanation), {
            narrative: true,
          })
        : null,
      row("Restricted funds tracked", yesNo(vetting.restricted_funds_tracked)),
      row("Restricted funds misused", yesNo(vetting.restricted_funds_misused)),
    ]),

    section("Fruit & Strategy", [
      contactRow("Primary output", [
        count(raw.primary_output_count),
        text(raw.primary_output_unit),
      ]),
      row("Theory of change", text(raw.theory_of_change), { narrative: true }),
      row("Primary strategy", text(raw.strategy_description), {
        narrative: true,
      }),
      row(
        "How spiritual transformation is measured",
        text(raw.spiritual_measurement_method),
        { narrative: true },
      ),
      row("Case study", text(raw.case_study_1), { narrative: true }),
      row("Third-party evaluation", yesNo(raw.third_party_evaluation)),
      row(
        "Fruit self-score (self-reported context)",
        scale(raw.fruit_self_score),
      ),
      row("Funding impact", text(raw.funding_impact), { narrative: true }),
    ]),

    section("External Relationships", [
      contactRow("Reference 1", [
        text(raw.ref_1_name),
        text(raw.ref_1_role),
        text(raw.ref_1_email),
        text(raw.ref_1_relationship),
      ]),
      contactRow("Reference 2", [
        text(raw.ref_2_name),
        text(raw.ref_2_role),
        text(raw.ref_2_email),
        text(raw.ref_2_relationship),
      ]),
      contactRow("Reference 3", [
        text(raw.ref_3_name),
        text(raw.ref_3_role),
        text(raw.ref_3_email),
        text(raw.ref_3_relationship),
      ]),
      contactRow("Church partner 1", [
        text(raw.partner_1_name),
        text(raw.partner_1_pastor),
        text(raw.partner_1_contact),
      ]),
      contactRow("Church partner 2", [
        text(raw.partner_2_name),
        text(raw.partner_2_pastor),
        text(raw.partner_2_contact),
      ]),
      row("Negative press", yesNo(negativePress)),
      // Conditional: only asked when negative press was disclosed.
      negativePress === true
        ? row("Negative press detail", text(raw.negative_press_notes), {
            narrative: true,
          })
        : null,
      row("ECFA or equivalent membership", ecfaMembership(raw)),
      // Conditional: only asked of a current or former member. The earlier
      // form stored the lapse answer for everyone, so it stays shown there.
      everEcfaMember ? row("Accountability body", text(raw.ecfa_body)) : null,
      ecfaStatus === "never"
        ? null
        : row("Membership ever lapsed or revoked", yesNo(raw.ecfa_lapsed)),
    ]),

    section("Documents & Attestation", [
      row(
        "Information is accurate and complete",
        confirmed(
          vetting.attests_information_is_true ?? raw.attestation_complete,
        ),
      ),
      row(
        "Authorizes SAVE to contact references and research independently",
        confirmed(raw.attestation_research),
      ),
      row("Signatory", text(vetting.attestation_name ?? raw.signatory_name)),
      row(
        "Signatory title",
        text(vetting.attestation_title ?? raw.signatory_title),
      ),
      row(
        "Signed",
        text(
          typeof vetting.attestation_signed_at === "string"
            ? vetting.attestation_signed_at.slice(0, 10)
            : raw.signed_at,
        ),
      ),
    ]),

    ...(retiredAnswers.length > 0
      ? [section(EARLIER_FORM_SECTION, retiredAnswers)]
      : []),
  ];
}

/**
 * Which answers of a Complete Application saved before explicit selection was
 * required equal the option the form used to pre-select. Each may be the
 * ministry's real answer or a default it never changed; the record cannot say
 * which, so staff confirm it with the ministry. Nothing is rewritten: the
 * answers stay exactly as submitted.
 *
 * One saved by the current form carries `VETTING_EXPLICIT_ANSWERS_MARKER` and
 * returns nothing, because every answer in it was chosen. The labels are the
 * ones staff see in the Complete Application above.
 */
export function vettingAnswersMatchingRetiredDefaults(
  vetting: VettingRow | null | undefined,
): string[] {
  if (!vetting) {
    return [];
  }

  const raw = rawRecord(vetting.raw_data);

  if (raw.answer_form === VETTING_EXPLICIT_ANSWERS_MARKER) {
    return [];
  }

  const retired = RETIRED_VETTING_DEFAULTS;
  const stored: Array<[string, unknown, unknown]> = [
    [
      "Marital status",
      choice(vetting.leader_marital_status),
      retired.leader_marital_status,
    ],
    [
      "Accountability structure",
      choice(vetting.leader_accountability),
      retired.leader_accountability,
    ],
    [
      "Decision-making model",
      choice(vetting.decision_making_model),
      retired.decision_making_model,
    ],
    [
      "Compensation set by the board",
      vetting.compensation_set_by_board,
      retired.compensation_set_by_board,
    ],
    [
      "Leadership conflict history",
      text(vetting.leadership_conflict_notes),
      retired.leadership_conflict_notes,
    ],
    [
      "Board confrontation willingness (leadership-reported)",
      vetting.board_confrontation_willingness,
      retired.board_confrontation_willingness,
    ],
    [
      "Staff doctrinal affirmation required",
      raw.doctrinal_affirmation_required,
      retired.doctrinal_affirmation_required,
    ],
    [
      "Syncretism practice",
      choice(raw.syncretism_practice),
      retired.syncretism_practice,
    ],
    [
      "Marriage and sexuality position public",
      raw.marriage_sexuality_public,
      retired.marriage_sexuality_public,
    ],
    [
      "Doctrinal clarity self-score",
      raw.doctrinal_clarity_self_score,
      retired.doctrinal_clarity_self_score,
    ],
    [
      "Independent board members",
      vetting.independent_board_count,
      retired.independent_board_count,
    ],
    [
      "Board meeting frequency",
      choice(vetting.board_meeting_frequency),
      retired.board_meeting_frequency,
    ],
    [
      "Conflict-of-interest policy",
      vetting.conflict_of_interest_policy,
      retired.conflict_of_interest_policy,
    ],
    [
      "Whistleblower policy",
      vetting.whistleblower_policy,
      retired.whistleblower_policy,
    ],
    [
      "Annual executive review",
      vetting.annual_ed_review,
      retired.annual_ed_review,
    ],
    [
      "Family members on the board",
      vetting.family_on_board,
      retired.family_on_board,
    ],
    [
      "Board turnover",
      text(raw.board_turnover_notes),
      retired.board_turnover_notes,
    ],
    [
      "Program expenses",
      vetting.program_expense_pct,
      retired.program_expense_pct,
    ],
    [
      "Overhead expenses",
      vetting.overhead_expense_pct,
      retired.overhead_expense_pct,
    ],
    [
      "Reserve fund level",
      choice(vetting.reserve_fund_level),
      retired.reserve_fund_level,
    ],
    [
      "Executive salary benchmarking",
      choice(vetting.exec_salary_benchmark),
      retired.exec_salary_benchmark,
    ],
    ["Recent deficit", vetting.recent_deficit, retired.recent_deficit],
    [
      "Restricted funds tracked",
      vetting.restricted_funds_tracked,
      retired.restricted_funds_tracked,
    ],
    [
      "Restricted funds misused",
      vetting.restricted_funds_misused,
      retired.restricted_funds_misused,
    ],
    ["Cryptocurrency policy", raw.crypto_policy, retired.crypto_policy],
    ["Primary output", raw.primary_output_count, retired.primary_output_count],
    [
      "Third-party evaluation",
      raw.third_party_evaluation,
      retired.third_party_evaluation,
    ],
    [
      "Fruit self-score (self-reported context)",
      raw.fruit_self_score,
      retired.fruit_self_score,
    ],
    ["Negative press", raw.negative_press, retired.negative_press],
    ["ECFA or equivalent membership", raw.ecfa_member, retired.ecfa_member],
    ["Membership ever lapsed or revoked", raw.ecfa_lapsed, retired.ecfa_lapsed],
    [
      "Strategic clarity self-score",
      raw.strategic_clarity_self_score,
      retired.strategic_clarity_self_score,
    ],
  ];

  return stored
    .filter(([, value, retiredValue]) => value === retiredValue)
    .map(([label]) => label);
}

"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { RUN_START_ATTEMPTS, startEvaluationRun } from "@/lib/evaluation-run";
import { vettingRunToken } from "@/lib/internal-token";
import { createClient } from "@/lib/supabase/server";
import { hasEarlierRiskWording } from "@/lib/risk-disclosures";
import { describeSaveError } from "@/lib/save-error";
import type {
  Applications,
  Document as DocumentRow,
  InquiryResponse,
  VettingResponse,
} from "@/lib/supabase/types";
import { getViewerContext } from "@/lib/view-mode";
import type { ViewMode } from "@/lib/view-mode-shared";
import {
  APPLICATION_FORM_VERSION,
  mergeStoredAnswers,
  readEcfaStatus,
  VETTING_EXPLICIT_ANSWERS_MARKER,
  vettingFormSchema,
  type VettingFormValues,
} from "@/lib/vetting";
import {
  buildAttestationColumns,
  readAttestation,
  signatureDate,
} from "@/lib/vetting-attestation";
import {
  buildInquiryContext,
  EMPTY_INQUIRY_CONTEXT,
  type InquiryContext,
} from "@/lib/vetting-inquiry-context";

type VettingLoadResult = {
  applicationId: string | null;
  applicationStatus: string | null;
  canPreview: boolean;
  currentViewMode: ViewMode;
  initialValues: Partial<VettingFormValues>;
  /** The ministry's own inquiry answers, for it to review and correct. */
  inquiryContext: InquiryContext;
  organizationId: string | null;
  readOnly: boolean;
  submittedAt: string | null;
  uploadedDocuments: Partial<
    Record<string, { fileName: string; storagePath: string }>
  >;
};

type VettingDraftResult = {
  applicationId?: string;
  error?: string;
  /**
   * On a submission: whether the evaluation run was started. False means the
   * submission is recorded but its evaluation waits for SAVE staff.
   */
  evaluationStarted?: boolean;
};

/**
 * This deployment's own origin, for the server-to-server call that starts
 * background vetting. Built from the host the platform routed the request to,
 * never from the client-supplied Origin header.
 */
function getSelfBaseUrl() {
  const headerList = headers();
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host");
  const protocol =
    headerList.get("x-forwarded-proto") ??
    (host?.startsWith("localhost") || host?.startsWith("127.0.0.1")
      ? "http"
      : "https");

  return host ? `${protocol}://${host}` : "http://localhost:3000";
}

async function getMinistryApplicationContext() {
  const viewer = await getViewerContext();

  if (!viewer.userId) {
    redirect("/login");
  }

  if (!viewer.organizationId || viewer.realRole !== "ministry") {
    redirect("/portal");
  }

  const supabase = createClient();
  const { data: application } = await supabase
    .from("applications")
    .select("id, status")
    .eq("organization_id", viewer.organizationId!)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const resolvedApplication = application as Pick<
    Applications,
    "id" | "status"
  > | null;

  return {
    applicationId: resolvedApplication?.id ?? null,
    applicationStatus: resolvedApplication?.status ?? null,
    canPreview: viewer.canPreview,
    currentViewMode: viewer.currentViewMode,
    organizationId: viewer.organizationId!,
    supabase,
    userId: viewer.userId,
  };
}

function asFormValue<T>(value: T | null | undefined): T | undefined {
  return value ?? undefined;
}

function isReadOnlyStatus(status: string | null, submittedAt: string | null) {
  if (submittedAt) {
    return true;
  }

  return [
    "vetting_submitted",
    "under_review",
    "approved",
    "declined",
    "hard_stop",
    "decided",
  ].includes(status ?? "");
}

export async function loadVettingDraft(): Promise<VettingLoadResult> {
  const {
    applicationId,
    applicationStatus,
    canPreview,
    currentViewMode,
    organizationId,
    supabase,
  } = await getMinistryApplicationContext();

  if (!applicationId) {
    return {
      applicationId: null,
      applicationStatus,
      canPreview,
      currentViewMode,
      initialValues: {},
      inquiryContext: EMPTY_INQUIRY_CONTEXT,
      organizationId,
      readOnly: false,
      submittedAt: null,
      uploadedDocuments: {},
    };
  }

  const reads = await Promise.all([
    supabase
      .from("vetting_responses")
      .select("*")
      .eq("application_id", applicationId)
      .maybeSingle(),
    supabase
      .from("documents")
      .select("document_type, file_name, storage_path")
      .eq("application_id", applicationId),
    supabase
      .from("inquiry_responses")
      .select("*")
      .eq("application_id", applicationId)
      .maybeSingle(),
    supabase
      .from("organizations")
      .select(
        "legal_name, dba_name, ein, year_founded, state_of_incorporation, entity_type, primary_focus, countries, geographic_scope, website_url",
      )
      .eq("id", organizationId)
      .maybeSingle(),
  ]);
  const unread = reads.find(({ error }) => error)?.error;

  // An empty form shown in place of the stored answers could be saved over
  // them, so the page fails instead.
  if (unread) {
    throw new Error(`The application could not be read: ${unread.message}`);
  }

  const [
    { data: vetting },
    { data: documents },
    { data: inquiry },
    { data: organization },
  ] = reads;
  const inquiryContext = buildInquiryContext({
    inquiry: inquiry as InquiryResponse | null,
    organization,
    vetting: vetting as VettingResponse | null,
  });

  const resolvedVetting = vetting as VettingResponse | null;
  const rawData =
    resolvedVetting?.raw_data &&
    typeof resolvedVetting.raw_data === "object" &&
    !Array.isArray(resolvedVetting.raw_data)
      ? (resolvedVetting.raw_data as Record<string, unknown>)
      : {};

  const uploadedDocuments = (
    (documents ?? []) as Pick<
      DocumentRow,
      "document_type" | "file_name" | "storage_path"
    >[]
  ).reduce<VettingLoadResult["uploadedDocuments"]>((acc, document) => {
    acc[document.document_type] = {
      fileName: document.file_name,
      storagePath: document.storage_path,
    };
    return acc;
  }, {});

  return {
    applicationId,
    applicationStatus,
    canPreview,
    currentViewMode,
    initialValues: {
      annual_ed_review: resolvedVetting?.annual_ed_review ?? undefined,
      // The columns are canonical; raw_data is read as a fallback so drafts
      // saved before the columns existed still resume correctly.
      attestation_complete: readAttestation(resolvedVetting, rawData)
        .attestation_complete,
      attestation_research: asFormValue(
        rawData.attestation_research as boolean | undefined,
      ),
      board_confrontation_willingness:
        resolvedVetting?.board_confrontation_willingness ?? undefined,
      board_meeting_frequency: asFormValue(
        resolvedVetting?.board_meeting_frequency as
          | VettingFormValues["board_meeting_frequency"]
          | null
          | undefined,
      ),
      board_turnover_notes: asFormValue(
        rawData.board_turnover_notes as string | undefined,
      ),
      case_study_1: asFormValue(rawData.case_study_1 as string | undefined),
      case_study_consent: asFormValue(
        rawData.case_study_consent as boolean | undefined,
      ),
      compensation_set_by_board:
        resolvedVetting?.compensation_set_by_board ?? undefined,
      conflict_of_interest_policy:
        resolvedVetting?.conflict_of_interest_policy ?? undefined,
      decision_making_model: asFormValue(
        resolvedVetting?.decision_making_model === "Lead pastor with staff"
          ? ("Lead pastor with staff input" as VettingFormValues["decision_making_model"])
          : (resolvedVetting?.decision_making_model as
              | VettingFormValues["decision_making_model"]
              | null
              | undefined),
      ),
      deficit_explanation: asFormValue(
        rawData.deficit_explanation as string | undefined,
      ),
      doctrinal_affirmation_required: asFormValue(
        rawData.doctrinal_affirmation_required as boolean | undefined,
      ),
      ecfa_body: asFormValue(rawData.ecfa_body as string | undefined),
      ecfa_lapsed: asFormValue(rawData.ecfa_lapsed as boolean | undefined),
      ecfa_status: readEcfaStatus(rawData),
      family_on_board: resolvedVetting?.family_on_board ?? undefined,
      family_on_board_relationship: asFormValue(
        rawData.family_on_board_relationship as string | undefined,
      ),
      fruit_self_score: asFormValue(
        rawData.fruit_self_score as number | undefined,
      ),
      funding_impact: asFormValue(rawData.funding_impact as string | undefined),
      gospel_presentation: asFormValue(
        rawData.gospel_presentation as string | undefined,
      ),
      independent_board_count:
        resolvedVetting?.independent_board_count ?? undefined,
      inquiry_changes: asFormValue(
        rawData.inquiry_changes as string | undefined,
      ),
      inquiry_still_accurate: asFormValue(
        rawData.inquiry_still_accurate as boolean | undefined,
      ),
      leader_accountability: asFormValue(
        (resolvedVetting?.leader_accountability === "Yes formal"
          ? "Yes, formal structure"
          : resolvedVetting?.leader_accountability === "Yes informal"
            ? "Yes, informal"
            : resolvedVetting?.leader_accountability) as
          | VettingFormValues["leader_accountability"]
          | null
          | undefined,
      ),
      leader_conversion_narrative: asFormValue(
        resolvedVetting?.leader_conversion_narrative,
      ),
      leader_marital_status: asFormValue(
        (resolvedVetting?.leader_marital_status === "Divorced prior to ministry"
          ? "Divorced, prior to ministry"
          : resolvedVetting?.leader_marital_status ===
              "Divorced during ministry"
            ? "Divorced, during ministry"
            : resolvedVetting?.leader_marital_status) as
          | VettingFormValues["leader_marital_status"]
          | null
          | undefined,
      ),
      leadership_conflict_notes: asFormValue(
        resolvedVetting?.leadership_conflict_notes,
      ),
      marriage_sexuality_public: asFormValue(
        rawData.marriage_sexuality_public as boolean | undefined,
      ),
      marriage_sexuality_url: asFormValue(
        rawData.marriage_sexuality_url as string | undefined,
      ),
      negative_press: asFormValue(
        rawData.negative_press as boolean | undefined,
      ),
      negative_press_notes: asFormValue(
        rawData.negative_press_notes as string | undefined,
      ),
      overhead_expense_pct: resolvedVetting?.overhead_expense_pct ?? undefined,
      partner_1_contact: asFormValue(
        rawData.partner_1_contact as string | undefined,
      ),
      partner_1_name: asFormValue(rawData.partner_1_name as string | undefined),
      partner_1_pastor: asFormValue(
        rawData.partner_1_pastor as string | undefined,
      ),
      partner_2_contact: asFormValue(
        rawData.partner_2_contact as string | undefined,
      ),
      partner_2_name: asFormValue(rawData.partner_2_name as string | undefined),
      partner_2_pastor: asFormValue(
        rawData.partner_2_pastor as string | undefined,
      ),
      primary_output_count: asFormValue(
        rawData.primary_output_count as number | undefined,
      ),
      primary_output_unit: asFormValue(
        rawData.primary_output_unit as string | undefined,
      ),
      program_expense_pct: resolvedVetting?.program_expense_pct ?? undefined,
      recent_deficit: resolvedVetting?.recent_deficit ?? undefined,
      recent_financial_investigation: asFormValue(
        rawData.recent_financial_investigation as boolean | undefined,
      ),
      recent_financial_investigation_details: asFormValue(
        rawData.recent_financial_investigation_details as string | undefined,
      ),
      recent_legal_action: asFormValue(
        rawData.recent_legal_action as boolean | undefined,
      ),
      recent_legal_action_details: asFormValue(
        rawData.recent_legal_action_details as string | undefined,
      ),
      recent_moral_failure: asFormValue(
        rawData.recent_moral_failure as boolean | undefined,
      ),
      recent_moral_failure_details: asFormValue(
        rawData.recent_moral_failure_details as string | undefined,
      ),
      risk_reconfirmation_required: hasEarlierRiskWording(
        inquiry as InquiryResponse | null,
      ),
      ref_1_email: asFormValue(rawData.ref_1_email as string | undefined),
      ref_1_name: asFormValue(rawData.ref_1_name as string | undefined),
      ref_1_relationship: asFormValue(
        rawData.ref_1_relationship as string | undefined,
      ),
      ref_1_role: asFormValue(rawData.ref_1_role as string | undefined),
      ref_2_email: asFormValue(rawData.ref_2_email as string | undefined),
      ref_2_name: asFormValue(rawData.ref_2_name as string | undefined),
      ref_2_relationship: asFormValue(
        rawData.ref_2_relationship as string | undefined,
      ),
      ref_2_role: asFormValue(rawData.ref_2_role as string | undefined),
      ref_3_email: asFormValue(rawData.ref_3_email as string | undefined),
      ref_3_name: asFormValue(rawData.ref_3_name as string | undefined),
      ref_3_relationship: asFormValue(
        rawData.ref_3_relationship as string | undefined,
      ),
      ref_3_role: asFormValue(rawData.ref_3_role as string | undefined),
      reserve_fund_level: asFormValue(
        (resolvedVetting?.reserve_fund_level === "No reserve"
          ? "No reserve fund"
          : resolvedVetting?.reserve_fund_level === "Less than 3 months"
            ? "Less than 3 months operating"
            : resolvedVetting?.reserve_fund_level) as
          | VettingFormValues["reserve_fund_level"]
          | null
          | undefined,
      ),
      restricted_funds_misused:
        resolvedVetting?.restricted_funds_misused ?? undefined,
      restricted_funds_tracked:
        resolvedVetting?.restricted_funds_tracked ?? undefined,
      signed_at:
        readAttestation(resolvedVetting, rawData).signed_at ??
        new Date().toISOString().slice(0, 10),
      signatory_name: readAttestation(resolvedVetting, rawData).signatory_name,
      signatory_title: readAttestation(resolvedVetting, rawData)
        .signatory_title,
      strategy_description: asFormValue(
        rawData.strategy_description as string | undefined,
      ),
      syncretism_practice: asFormValue(
        rawData.syncretism_practice as
          | VettingFormValues["syncretism_practice"]
          | undefined,
      ),
      theory_of_change: asFormValue(
        rawData.theory_of_change as string | undefined,
      ),
      third_party_evaluation: asFormValue(
        rawData.third_party_evaluation as boolean | undefined,
      ),
      spiritual_measurement_method: asFormValue(
        rawData.spiritual_measurement_method as string | undefined,
      ),
      whistleblower_policy: resolvedVetting?.whistleblower_policy ?? undefined,
    },
    inquiryContext,
    organizationId,
    readOnly: isReadOnlyStatus(
      applicationStatus,
      resolvedVetting?.submitted_at ?? null,
    ),
    submittedAt: resolvedVetting?.submitted_at ?? null,
    uploadedDocuments,
  };
}

function mapVettingToPersistence(values: VettingFormValues) {
  return {
    direct: {
      annual_ed_review: values.annual_ed_review,
      application_id: "",
      // The signed attestation belongs in its own columns, not only in
      // raw_data. The mapping lives in `buildAttestationColumns` so the write
      // and the read are covered by tests against this exact code.
      ...buildAttestationColumns(values),
      board_confrontation_willingness: values.board_confrontation_willingness,
      board_meeting_frequency: values.board_meeting_frequency,
      compensation_set_by_board: values.compensation_set_by_board,
      conflict_of_interest_policy: values.conflict_of_interest_policy,
      decision_making_model:
        values.decision_making_model === "Lead pastor with staff input"
          ? "Lead pastor with staff"
          : values.decision_making_model,
      family_on_board: values.family_on_board,
      independent_board_count: values.independent_board_count,
      leader_accountability:
        values.leader_accountability === "Yes, formal structure"
          ? "Yes formal"
          : values.leader_accountability === "Yes, informal"
            ? "Yes informal"
            : values.leader_accountability,
      leader_conversion_narrative: values.leader_conversion_narrative,
      leader_marital_status:
        values.leader_marital_status === "Divorced, prior to ministry"
          ? "Divorced prior to ministry"
          : values.leader_marital_status === "Divorced, during ministry"
            ? "Divorced during ministry"
            : values.leader_marital_status,
      leadership_conflict_notes: values.leadership_conflict_notes,
      overhead_expense_pct: values.overhead_expense_pct,
      program_expense_pct: values.program_expense_pct,
      raw_data: {},
      recent_deficit: values.recent_deficit,
      reserve_fund_level:
        values.reserve_fund_level === "No reserve fund"
          ? "No reserve"
          : values.reserve_fund_level === "Less than 3 months operating"
            ? "Less than 3 months"
            : values.reserve_fund_level,
      restricted_funds_misused: values.restricted_funds_misused,
      restricted_funds_tracked: values.restricted_funds_tracked,
      whistleblower_policy: values.whistleblower_policy,
    },
    rawData: {
      // Saved by the form that requires every answer to be chosen.
      answer_form: VETTING_EXPLICIT_ANSWERS_MARKER,
      form_version: APPLICATION_FORM_VERSION,
      attestation_complete: values.attestation_complete,
      attestation_research: values.attestation_research,
      board_turnover_notes: values.board_turnover_notes,
      case_study_1: values.case_study_1,
      case_study_consent: values.case_study_consent,
      deficit_explanation: values.deficit_explanation,
      doctrinal_affirmation_required: values.doctrinal_affirmation_required,
      ecfa_body: values.ecfa_body,
      ecfa_lapsed: values.ecfa_lapsed,
      // Scoring reads membership as Yes or No: a current member scores as
      // one, a former or never member does not, exactly as before.
      ecfa_member: values.ecfa_status
        ? values.ecfa_status === "current"
        : undefined,
      ecfa_status: values.ecfa_status || undefined,
      family_on_board_relationship: values.family_on_board_relationship,
      fruit_self_score: values.fruit_self_score,
      funding_impact: values.funding_impact,
      gospel_presentation: values.gospel_presentation,
      inquiry_changes: values.inquiry_changes,
      inquiry_still_accurate: values.inquiry_still_accurate,
      marriage_sexuality_public: values.marriage_sexuality_public,
      marriage_sexuality_url: values.marriage_sexuality_url,
      negative_press: values.negative_press,
      negative_press_notes: values.negative_press_notes,
      partner_1_contact: values.partner_1_contact,
      partner_1_name: values.partner_1_name,
      partner_1_pastor: values.partner_1_pastor,
      partner_2_contact: values.partner_2_contact,
      partner_2_name: values.partner_2_name,
      partner_2_pastor: values.partner_2_pastor,
      primary_output_count: values.primary_output_count,
      primary_output_unit: values.primary_output_unit,
      recent_financial_investigation: values.recent_financial_investigation,
      recent_financial_investigation_details:
        values.recent_financial_investigation_details,
      recent_legal_action: values.recent_legal_action,
      recent_legal_action_details: values.recent_legal_action_details,
      recent_moral_failure: values.recent_moral_failure,
      recent_moral_failure_details: values.recent_moral_failure_details,
      ref_1_email: values.ref_1_email,
      ref_1_name: values.ref_1_name,
      ref_1_relationship: values.ref_1_relationship,
      ref_1_role: values.ref_1_role,
      ref_2_email: values.ref_2_email,
      ref_2_name: values.ref_2_name,
      ref_2_relationship: values.ref_2_relationship,
      ref_2_role: values.ref_2_role,
      ref_3_email: values.ref_3_email,
      ref_3_name: values.ref_3_name,
      ref_3_relationship: values.ref_3_relationship,
      ref_3_role: values.ref_3_role,
      signed_at: values.signed_at,
      signatory_name: values.signatory_name,
      signatory_title: values.signatory_title,
      strategy_description: values.strategy_description,
      syncretism_practice: values.syncretism_practice,
      theory_of_change: values.theory_of_change,
      third_party_evaluation: values.third_party_evaluation,
      spiritual_measurement_method: values.spiritual_measurement_method,
    },
  };
}

export async function saveVettingDraft(
  values: VettingFormValues,
  applicationId?: string | null,
): Promise<VettingDraftResult> {
  const context = await getMinistryApplicationContext();

  // Only the ministry's own current application, and only while the Complete
  // Application is open: after the inquiry is approved and before it is
  // submitted. Saving used to be allowed after submission and even after a
  // decision, and each save cleared submitted_at — silently un-submitting
  // answers SAVE had already scored.
  const resolvedApplicationId = context.applicationId;

  if (!resolvedApplicationId) {
    return { error: "No application is available for the SAVE Standard." };
  }

  if (applicationId && applicationId !== resolvedApplicationId) {
    return { error: "Application not found." };
  }

  if (context.applicationStatus !== "inquiry_approved") {
    return {
      error:
        context.applicationStatus === "vetting_submitted" ||
        context.applicationStatus === "under_review" ||
        context.applicationStatus === "approved" ||
        context.applicationStatus === "declined" ||
        context.applicationStatus === "hard_stop"
          ? "Your Complete Application has been submitted and can no longer be edited."
          : "This form will be unlocked once your inquiry has been approved.",
    };
  }

  const { data: existing, error: existingError } = await context.supabase
    .from("vetting_responses")
    .select("submitted_at, raw_data")
    .eq("application_id", resolvedApplicationId)
    .maybeSingle();

  // Without the stored answers a save could not keep the ones this form no
  // longer asks, so it is refused rather than risk erasing them.
  if (existingError) {
    return { error: "Your answers could not be saved. Please try again." };
  }

  const stored = existing as Pick<
    VettingResponse,
    "raw_data" | "submitted_at"
  > | null;

  if (stored?.submitted_at) {
    return {
      error:
        "Your Complete Application has been submitted and can no longer be edited.",
    };
  }

  const db = context.supabase;
  const payload = mapVettingToPersistence(values);

  const { error } = await db.from("vetting_responses").upsert(
    {
      ...payload.direct,
      application_id: resolvedApplicationId,
      raw_data: mergeStoredAnswers(
        stored?.raw_data,
        payload.rawData,
      ) as VettingResponse["raw_data"],
      submitted_at: null,
    },
    {
      onConflict: "application_id",
    },
  );

  if (error) {
    return { error: describeSaveError(error) };
  }

  return { applicationId: resolvedApplicationId };
}

export async function submitVetting(
  values: VettingFormValues,
  applicationId?: string | null,
): Promise<VettingDraftResult> {
  const submitting = await getMinistryApplicationContext();

  if (!submitting.applicationId) {
    return { error: "No application is available for submission." };
  }

  const { data: inquiry, error: inquiryError } = await submitting.supabase
    .from("inquiry_responses")
    .select("legal_action, moral_failure, financial_investigation, raw_data")
    .eq("application_id", submitting.applicationId)
    .maybeSingle();

  if (inquiryError) {
    return {
      error: "Your application could not be submitted. Please try again.",
    };
  }

  const parsed = vettingFormSchema.safeParse({
    ...values,
    // Decided from the stored inquiry, never from what the browser sent.
    risk_reconfirmation_required: hasEarlierRiskWording(
      inquiry as InquiryResponse | null,
    ),
    // Signed on the day it is submitted, not the day the draft was started.
    signed_at: signatureDate(values.signed_at),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message };
  }

  const draft = await saveVettingDraft(parsed.data, applicationId);

  if (draft.error || !draft.applicationId) {
    return draft;
  }

  const {
    applicationId: contextApplicationId,
    organizationId,
    supabase,
  } = await getMinistryApplicationContext();
  const resolvedApplicationId = draft.applicationId ?? contextApplicationId;

  if (!resolvedApplicationId) {
    return { error: "No application is available for submission." };
  }

  const db = supabase;

  const { error: vettingError } = await db
    .from("vetting_responses")
    .update({ submitted_at: new Date().toISOString() })
    .eq("application_id", resolvedApplicationId);

  if (vettingError) {
    return { error: describeSaveError(vettingError) };
  }

  const { error } = await db
    .from("applications")
    .update({ status: "vetting_submitted" })
    .eq("id", resolvedApplicationId)
    .eq("organization_id", organizationId);

  if (error) {
    return { error: describeSaveError(error) };
  }

  // The submission is recorded and locked from here on, so a run that cannot
  // be started is SAVE's to fix, not the ministry's: telling the ministry its
  // submission failed would be untrue. Staff see the application waiting for
  // its evaluation and can start it from the workspace.
  const start = await startEvaluationRun({
    token: vettingRunToken(resolvedApplicationId) ?? "",
    url: `${getSelfBaseUrl()}/api/vetting/${resolvedApplicationId}/run`,
  });

  if (!start.started) {
    console.error(
      `The evaluation run for application ${resolvedApplicationId} could not be started after ${RUN_START_ATTEMPTS} attempts: ${start.reason}. The submission is recorded; staff can run the pipeline from the workspace.`,
    );
  }

  return {
    applicationId: resolvedApplicationId,
    evaluationStarted: start.started,
  };
}

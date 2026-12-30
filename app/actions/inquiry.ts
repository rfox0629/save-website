"use server";

import { redirect } from "next/navigation";

import { inquiryFormSchema, type InquiryFormValues } from "@/lib/inquiry";
import {
  mapDraftToPersistence,
  normalizeLoadedRawData,
} from "@/lib/inquiry-persistence";
import { recordDisclosureFlags } from "@/lib/record-disclosure-flags";
import {
  earlierRiskAnswers,
  type RiskField,
  riskWordingForSave,
} from "@/lib/risk-disclosures";
import { describeSaveError } from "@/lib/save-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type {
  Applications,
  InquiryResponse,
  Organizations,
} from "@/lib/supabase/types";
import { mergeStoredAnswers } from "@/lib/vetting";
import { getViewerContext } from "@/lib/view-mode";
import type { ViewMode } from "@/lib/view-mode-shared";

type InquiryLoadResult = {
  applicationId: string | null;
  applicationStatus: string | null;
  currentViewMode: ViewMode;
  /** Risk questions answered only before they named a time period. */
  earlierRiskAnswers: RiskField[];
  initialValues: Partial<InquiryFormValues>;
  readOnly: boolean;
  submittedAt: string | null;
  canPreview: boolean;
};

type InquiryDraftResult = {
  applicationId?: string;
  error?: string;
};

async function getMinistryContext() {
  const viewer = await getViewerContext();

  if (!viewer.userId) {
    redirect("/login");
  }

  if (!viewer.organizationId || viewer.realRole !== "ministry") {
    redirect("/dashboard");
  }

  return {
    canPreview: viewer.canPreview,
    currentViewMode: viewer.currentViewMode,
    organizationId: viewer.organizationId!,
    supabase: createClient(),
    userId: viewer.userId,
  };
}

const INQUIRY_LOCKED =
  "This inquiry has been submitted and can no longer be edited. SAVE will reopen it if more information is needed.";

/**
 * The server decides whether the inquiry may be written, not the form. The
 * application must belong to the signed-in ministry, and the inquiry must be
 * a draft or reopened by a request for more information.
 */
async function resolveEditableInquiry(
  context: Awaited<ReturnType<typeof getMinistryContext>>,
  applicationId: string | null | undefined,
): Promise<{
  applicationId: string | null;
  error?: string;
  reopened?: boolean;
}> {
  const query = context.supabase
    .from("applications")
    .select("id, status")
    .eq("organization_id", context.organizationId);
  const { data: application } = applicationId
    ? await query.eq("id", applicationId).maybeSingle()
    : await query
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
  const resolved = application as { id: string; status: string } | null;

  if (applicationId && !resolved) {
    return { applicationId: null, error: "Application not found." };
  }

  if (!resolved) {
    return { applicationId: null };
  }

  const { data: inquiry } = await context.supabase
    .from("inquiry_responses")
    .select("submitted_at")
    .eq("application_id", resolved.id)
    .maybeSingle();

  if (
    isReadOnlyStatus(
      resolved.status,
      (inquiry as { submitted_at: string | null } | null)?.submitted_at ?? null,
    )
  ) {
    return { applicationId: resolved.id, error: INQUIRY_LOCKED };
  }

  return {
    applicationId: resolved.id,
    reopened: resolved.status === "more_info_requested",
  };
}

function asFormValue<T>(value: T | null | undefined): T | undefined {
  return value ?? undefined;
}

function isReadOnlyStatus(status: string | null, submittedAt: string | null) {
  // SAVE has asked for more information, so the ministry can edit and resubmit
  // even though it submitted once already.
  if (status === "more_info_requested") {
    return false;
  }

  if (submittedAt) {
    return true;
  }

  return [
    "inquiry_approved",
    "inquiry_rejected",
    "vetting_submitted",
    "under_review",
    "approved",
    "declined",
    "hard_stop",
    "decided",
  ].includes(status ?? "");
}

export async function loadInquiryDraft(): Promise<InquiryLoadResult> {
  const { canPreview, currentViewMode, organizationId, supabase } =
    await getMinistryContext();

  const { data: application, error: applicationError } = await supabase
    .from("applications")
    .select("id, status")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const resolvedApplication = application as Pick<
    Applications,
    "id" | "status"
  > | null;

  const [
    { data: organization, error: organizationError },
    { data: inquiry, error: inquiryError },
  ] = await Promise.all([
    supabase
      .from("organizations")
      .select(
        "legal_name, dba_name, ein, year_founded, state_of_incorporation, entity_type, primary_focus, countries, geographic_scope, website_url",
      )
      .eq("id", organizationId)
      .maybeSingle(),
    resolvedApplication
      ? supabase
          .from("inquiry_responses")
          .select(
            "lead_name, years_in_role, theological_education, ordination_status, board_size, board_compensated, denomination, doctrinal_statement_url, scripture_position, gospel_clarity, baptism_position, annual_revenue_range, funding_sources, files_990, audit_level, board_approved_budget, annual_reach, key_metric, has_references, legal_action, moral_failure, financial_investigation, funding_rationale, referral_source, raw_data, submitted_at",
          )
          .eq("application_id", resolvedApplication.id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const unread = applicationError ?? organizationError ?? inquiryError;

  // An empty form shown in place of the stored answers could be saved over
  // them, so the page fails instead.
  if (unread) {
    throw new Error(`The inquiry could not be read: ${unread.message}`);
  }

  const resolvedOrganization = organization as Pick<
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
  > | null;
  const resolvedInquiry = inquiry as Pick<
    InquiryResponse,
    | "annual_reach"
    | "annual_revenue_range"
    | "audit_level"
    | "baptism_position"
    | "board_approved_budget"
    | "board_compensated"
    | "board_size"
    | "denomination"
    | "doctrinal_statement_url"
    | "files_990"
    | "financial_investigation"
    | "funding_rationale"
    | "funding_sources"
    | "gospel_clarity"
    | "has_references"
    | "key_metric"
    | "lead_name"
    | "legal_action"
    | "moral_failure"
    | "ordination_status"
    | "raw_data"
    | "referral_source"
    | "scripture_position"
    | "submitted_at"
    | "theological_education"
    | "years_in_role"
  > | null;

  const rawData =
    resolvedInquiry?.raw_data &&
    typeof resolvedInquiry.raw_data === "object" &&
    !Array.isArray(resolvedInquiry.raw_data)
      ? (resolvedInquiry.raw_data as Record<string, unknown>)
      : null;
  const normalized = normalizeLoadedRawData(rawData);

  return {
    applicationId: resolvedApplication?.id ?? null,
    applicationStatus: resolvedApplication?.status ?? null,
    canPreview,
    currentViewMode,
    earlierRiskAnswers: earlierRiskAnswers(resolvedInquiry),
    initialValues: {
      annual_reach: resolvedInquiry?.annual_reach ?? undefined,
      annual_revenue_range: asFormValue(
        resolvedInquiry?.annual_revenue_range as
          | InquiryFormValues["annual_revenue_range"]
          | null
          | undefined,
      ),
      attestation_complete: normalized.attestation_complete,
      attestation_research: normalized.attestation_research,
      audit_level: asFormValue(
        resolvedInquiry?.audit_level as
          | InquiryFormValues["audit_level"]
          | null
          | undefined,
      ),
      baptism_position: asFormValue(
        resolvedInquiry?.baptism_position as
          | InquiryFormValues["baptism_position"]
          | null
          | undefined,
      ),
      board_approved_budget:
        resolvedInquiry?.board_approved_budget ?? undefined,
      board_compensated: asFormValue(
        normalized.board_compensated as
          | InquiryFormValues["board_compensated"]
          | undefined,
      ),
      board_size: resolvedInquiry?.board_size ?? undefined,
      countries: (normalized.countries ??
        resolvedOrganization?.countries ??
        undefined) as InquiryFormValues["countries"] | undefined,
      dba_name: resolvedOrganization?.dba_name ?? undefined,
      denomination: asFormValue(
        resolvedInquiry?.denomination as
          | InquiryFormValues["denomination"]
          | null
          | undefined,
      ),
      doctrinal_statement_public: normalized.doctrinal_statement_public,
      doctrinal_statement_url:
        resolvedInquiry?.doctrinal_statement_url ?? undefined,
      ein: resolvedOrganization?.ein ?? undefined,
      entity_type: asFormValue(
        (resolvedOrganization?.entity_type === "501c3"
          ? "501(c)(3)"
          : resolvedOrganization?.entity_type === "501c4"
            ? "501(c)(4)"
            : resolvedOrganization?.entity_type) as
          | InquiryFormValues["entity_type"]
          | null
          | undefined,
      ),
      // The chosen label wins. Without one, only a stored true or false says
      // Yes or No: null is unanswered (or "Exempt" in old rows, which kept
      // the label), so it is never shown as an answer the ministry gave.
      files_990: asFormValue(
        (normalized.files_990 ??
          (resolvedInquiry?.files_990 === true
            ? "Yes"
            : resolvedInquiry?.files_990 === false
              ? "No"
              : undefined)) as InquiryFormValues["files_990"] | undefined,
      ),
      financial_investigation:
        resolvedInquiry?.financial_investigation ?? undefined,
      funding_rationale: resolvedInquiry?.funding_rationale ?? undefined,
      funding_sources: resolvedInquiry?.funding_sources as
        | InquiryFormValues["funding_sources"]
        | undefined,
      geographic_scope: asFormValue(
        resolvedOrganization?.geographic_scope?.[0] as
          | InquiryFormValues["geographic_scope"]
          | null
          | undefined,
      ),
      gospel_clarity: asFormValue(
        resolvedInquiry?.gospel_clarity as
          | InquiryFormValues["gospel_clarity"]
          | null
          | undefined,
      ),
      has_references: resolvedInquiry?.has_references ?? undefined,
      key_metric: resolvedInquiry?.key_metric ?? undefined,
      lead_name: resolvedInquiry?.lead_name ?? undefined,
      legal_action: resolvedInquiry?.legal_action ?? undefined,
      financial_investigation_details:
        normalized.financial_investigation_details,
      legal_action_details: normalized.legal_action_details,
      moral_failure_details: normalized.moral_failure_details,
      legal_name: resolvedOrganization?.legal_name ?? undefined,
      media_presence_url: normalized.media_presence_url,
      moral_failure: resolvedInquiry?.moral_failure ?? undefined,
      ordaining_body: normalized.ordaining_body,
      licensing_body: normalized.licensing_body,
      referral_source_other: normalized.referral_source_other,
      annual_interactions: normalized.annual_interactions,
      ordination_status: asFormValue(
        resolvedInquiry?.ordination_status as
          | InquiryFormValues["ordination_status"]
          | null
          | undefined,
      ),
      primary_focus: resolvedOrganization?.primary_focus?.map((focus) =>
        focus === "Relief/development"
          ? "Relief & development"
          : focus === "Media/publishing"
            ? "Media & publishing"
            : focus,
      ) as InquiryFormValues["primary_focus"] | undefined,
      referral_source: asFormValue(
        resolvedInquiry?.referral_source as
          | InquiryFormValues["referral_source"]
          | null
          | undefined,
      ),
      scripture_position: asFormValue(
        resolvedInquiry?.scripture_position as
          | InquiryFormValues["scripture_position"]
          | null
          | undefined,
      ),
      state_of_incorporation: asFormValue(
        resolvedOrganization?.state_of_incorporation as
          | InquiryFormValues["state_of_incorporation"]
          | null
          | undefined,
      ),
      theological_education: asFormValue(
        resolvedInquiry?.theological_education as
          | InquiryFormValues["theological_education"]
          | null
          | undefined,
      ),
      website_url: resolvedOrganization?.website_url ?? undefined,
      year_founded: resolvedOrganization?.year_founded ?? undefined,
      years_in_role: resolvedInquiry?.years_in_role ?? undefined,
    },
    readOnly: isReadOnlyStatus(
      resolvedApplication?.status ?? null,
      resolvedInquiry?.submitted_at ?? null,
    ),
    submittedAt: resolvedInquiry?.submitted_at ?? null,
  };
}

export async function saveInquiryDraft(
  values: Partial<InquiryFormValues>,
  applicationId?: string | null,
): Promise<InquiryDraftResult> {
  const context = await getMinistryContext();
  const { organizationId, supabase } = context;
  const db = supabase;
  const editable = await resolveEditableInquiry(context, applicationId);

  if (editable.error) {
    return { error: editable.error };
  }

  const payload = mapDraftToPersistence(values, {
    received: editable.reopened,
  });

  let resolvedApplicationId = editable.applicationId;

  if (!resolvedApplicationId) {
    // Ministries cannot insert applications themselves (the database refuses
    // it, so a ministry cannot create one in any status it likes). The
    // organisation comes from the signed-in profile, never from the client.
    const { data: application, error: applicationError } =
      await createAdminClient()
        .from("applications")
        .insert({
          organization_id: organizationId,
          status: "draft",
        })
        .select("id")
        .single();

    if (applicationError || !application) {
      return {
        error: describeSaveError(
          applicationError,
          "We could not create your draft application. Please try again.",
        ),
      };
    }

    resolvedApplicationId = application.id;
  }

  const { error: organizationError } = await db
    .from("organizations")
    .update(payload.organization)
    .eq("id", organizationId);

  if (organizationError) {
    return {
      error: describeSaveError(
        organizationError,
        organizationError.code === "23505"
          ? "SAVE could not save this EIN. Check the number; if it is right, contact SAVE."
          : undefined,
      ),
    };
  }

  // The stored answers say which wording the risk questions were answered
  // under, and hold anything this form does not send: both are kept.
  const { data: storedInquiry, error: storedError } = await db
    .from("inquiry_responses")
    .select("legal_action, moral_failure, financial_investigation, raw_data")
    .eq("application_id", resolvedApplicationId)
    .maybeSingle();

  if (storedError) {
    return { error: "Your answers could not be saved. Please try again." };
  }

  const stored = storedInquiry as Pick<
    InquiryResponse,
    "financial_investigation" | "legal_action" | "moral_failure" | "raw_data"
  > | null;

  const { error: inquiryError } = await db.from("inquiry_responses").upsert(
    {
      application_id: resolvedApplicationId,
      ...payload.inquiryResponse,
      raw_data: mergeStoredAnswers(stored?.raw_data, {
        ...payload.inquiryResponse.raw_data,
        ...riskWordingForSave(stored, values),
      }) as InquiryResponse["raw_data"],
      submitted_at: null,
    },
    {
      onConflict: "application_id",
    },
  );

  if (inquiryError) {
    return { error: describeSaveError(inquiryError) };
  }

  return { applicationId: resolvedApplicationId ?? undefined };
}

export async function submitInquiry(
  values: InquiryFormValues,
  applicationId?: string | null,
): Promise<InquiryDraftResult> {
  const parsed = inquiryFormSchema.safeParse(values);

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message };
  }

  const draftResult = await saveInquiryDraft(parsed.data, applicationId);

  if (draftResult.error || !draftResult.applicationId) {
    return draftResult;
  }

  const { organizationId, supabase } = await getMinistryContext();
  const db = supabase;

  const { error: inquiryError } = await db
    .from("inquiry_responses")
    .update({ submitted_at: new Date().toISOString() })
    .eq("application_id", draftResult.applicationId);

  if (inquiryError) {
    return { error: describeSaveError(inquiryError) };
  }

  const { error: applicationError } = await db
    .from("applications")
    .update({ status: "inquiry_submitted" })
    .eq("id", draftResult.applicationId)
    .eq("organization_id", organizationId);

  if (applicationError) {
    return { error: describeSaveError(applicationError) };
  }

  const { error: organizationError } = await db
    .from("organizations")
    .update({ status: "inquiry_submitted" })
    .eq("id", organizationId);

  if (organizationError) {
    return { error: describeSaveError(organizationError) };
  }

  // `inquiry_responses.submitted_at` holds only the latest submission, so each
  // submission and resubmission is also recorded as its own event. A ministry
  // answering a request for information never erases the evidence of what it
  // submitted the first time.
  // Ministries have no insert policy on inquiry_events, so this write was
  // silently refused and no submission was ever recorded. The application was
  // verified as this ministry's own above; record the event server-side.
  const { error: eventError } = await createAdminClient()
    .from("inquiry_events")
    .insert({
      application_id: draftResult.applicationId,
      kind: "submitted",
    });

  if (eventError) {
    console.error("Recording the inquiry submission event failed", eventError);
  }

  // A Yes to a risk question raises a medium flag for staff (M-4). The inquiry
  // is submitted either way, and the assessment run files any flag missed here.
  try {
    await recordDisclosureFlags(createAdminClient(), draftResult.applicationId);
  } catch (error) {
    console.error("Recording the inquiry's disclosure flags failed", error);
  }

  return { applicationId: draftResult.applicationId };
}

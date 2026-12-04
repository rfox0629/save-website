"use server";

import { redirect } from "next/navigation";

import { inquiryFormSchema, type InquiryFormValues } from "@/lib/inquiry";
import {
  PREVIEW_APPLICATION_ID,
  PREVIEW_ORGANIZATION_ID,
} from "@/lib/ministry";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type {
  Applications,
  InquiryResponse,
  Organizations,
} from "@/lib/supabase/types";
import { getViewerContext } from "@/lib/view-mode";
import type { ViewMode } from "@/lib/view-mode-shared";

type InquiryLoadResult = {
  applicationId: string | null;
  applicationStatus: string | null;
  currentViewMode: ViewMode;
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

  const isPreviewMinistry =
    viewer.canPreview && viewer.currentViewMode === "ministry";

  if (
    !isPreviewMinistry &&
    (!viewer.organizationId || viewer.realRole !== "ministry")
  ) {
    redirect("/dashboard");
  }

  return {
    canPreview: viewer.canPreview,
    currentViewMode: viewer.currentViewMode,
    isPreviewMinistry,
    organizationId: isPreviewMinistry
      ? PREVIEW_ORGANIZATION_ID
      : viewer.organizationId!,
    supabase: isPreviewMinistry ? createAdminClient() : await createClient(),
    userId: viewer.userId,
  };
}

const PREVIEW_READ_ONLY =
  "Preview mode is read-only. Staff cannot change a ministry's answers.";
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
): Promise<{ applicationId: string | null; error?: string }> {
  if (context.isPreviewMinistry) {
    return { applicationId: null, error: PREVIEW_READ_ONLY };
  }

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
      (inquiry as { submitted_at: string | null } | null)?.submitted_at ??
        null,
    )
  ) {
    return { applicationId: resolved.id, error: INQUIRY_LOCKED };
  }

  return { applicationId: resolved.id };
}

function asFormValue<T>(value: T | null | undefined): T | undefined {
  return value ?? undefined;
}

function normalizeLoadedValues(rawData: Record<string, unknown> | null) {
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
  };
}

function mapDraftToPersistence(values: InquiryFormValues) {
  return {
    inquiryResponse: {
      annual_reach: values.annual_reach,
      annual_revenue_range: values.annual_revenue_range,
      audit_level: values.audit_level,
      baptism_position: values.baptism_position,
      board_approved_budget: values.board_approved_budget,
      board_compensated: values.board_compensated !== "None compensated",
      board_size: values.board_size,
      denomination: values.denomination,
      doctrinal_statement_url: values.doctrinal_statement_public
        ? values.doctrinal_statement_url
        : null,
      files_990:
        values.files_990 === "Exempt" ? null : values.files_990 === "Yes",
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
        attestation_complete: values.attestation_complete,
        attestation_research: values.attestation_research,
        board_compensated: values.board_compensated,
        countries: values.countries,
        doctrinal_statement_public: values.doctrinal_statement_public,
        files_990: values.files_990,
        media_presence_url: values.media_presence_url,
        ordaining_body: values.ordaining_body,
      },
      referral_source: values.referral_source,
      scripture_position: values.scripture_position,
      theological_education: values.theological_education,
      years_in_role: values.years_in_role,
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
      geographic_scope: [values.geographic_scope],
      countries:
        values.geographic_scope === "International" ||
        values.geographic_scope === "Multi-national"
          ? values.countries
          : [],
      legal_name: values.legal_name,
      primary_focus: values.primary_focus.map((focus) =>
        focus === "Relief & development"
          ? "Relief/development"
          : focus === "Media & publishing"
            ? "Media/publishing"
            : focus,
      ),
      state_of_incorporation: values.state_of_incorporation,
      website_url: values.website_url || null,
      year_founded: values.year_founded,
    },
  };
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

  const { data: application } =
    currentViewMode === "ministry" && canPreview
      ? await supabase
          .from("applications")
          .select("id, status")
          .eq("id", PREVIEW_APPLICATION_ID)
          .maybeSingle()
      : await supabase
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

  const [{ data: organization }, { data: inquiry }] = await Promise.all([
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
      : Promise.resolve({ data: null }),
  ]);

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
  const normalized = normalizeLoadedValues(rawData);

  return {
    applicationId: resolvedApplication?.id ?? null,
    applicationStatus: resolvedApplication?.status ?? null,
    canPreview,
    currentViewMode,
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
      files_990: asFormValue(
        (normalized.files_990 ??
          (resolvedInquiry?.files_990 === null
            ? "Exempt"
            : resolvedInquiry?.files_990
              ? "Yes"
              : "No")) as InquiryFormValues["files_990"] | undefined,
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
      legal_name: resolvedOrganization?.legal_name ?? undefined,
      media_presence_url: normalized.media_presence_url,
      moral_failure: resolvedInquiry?.moral_failure ?? undefined,
      ordaining_body: normalized.ordaining_body,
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
    readOnly:
      currentViewMode === "ministry" && canPreview
        ? true
        : isReadOnlyStatus(
            resolvedApplication?.status ?? null,
            resolvedInquiry?.submitted_at ?? null,
          ),
    submittedAt: resolvedInquiry?.submitted_at ?? null,
  };
}

export async function saveInquiryDraft(
  values: InquiryFormValues,
  applicationId?: string | null,
): Promise<InquiryDraftResult> {
  const context = await getMinistryContext();
  const { organizationId, supabase } = context;
  const db = supabase;
  const editable = await resolveEditableInquiry(context, applicationId);

  if (editable.error) {
    return { error: editable.error };
  }

  const payload = mapDraftToPersistence(values);

  let resolvedApplicationId = editable.applicationId;

  if (!resolvedApplicationId) {
    // Ministries cannot insert applications themselves (the database refuses
    // it, so a ministry cannot create one in any status it likes). The
    // organisation comes from the signed-in profile, never from the client.
    const { data: application, error: applicationError } = await createAdminClient()
      .from("applications")
      .insert({
        organization_id: organizationId,
        status: "draft",
      })
      .select("id")
      .single();

    if (applicationError || !application) {
      return {
        error:
          applicationError?.message ??
          "We could not create your draft application.",
      };
    }

    resolvedApplicationId = application.id;
  }

  const { error: organizationError } = await db
    .from("organizations")
    .update(payload.organization)
    .eq("id", organizationId);

  if (organizationError) {
    return { error: organizationError.message };
  }

  const { error: inquiryError } = await db.from("inquiry_responses").upsert(
    {
      application_id: resolvedApplicationId,
      ...payload.inquiryResponse,
      submitted_at: null,
    },
    {
      onConflict: "application_id",
    },
  );

  if (inquiryError) {
    return { error: inquiryError.message };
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

  if (parsed.data.moral_failure || parsed.data.financial_investigation) {
    return {
      error:
        "Based on your response, we are unable to proceed with this application at this time.",
    };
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
    return { error: inquiryError.message };
  }

  const { error: applicationError } = await db
    .from("applications")
    .update({ status: "inquiry_submitted" })
    .eq("id", draftResult.applicationId)
    .eq("organization_id", organizationId);

  if (applicationError) {
    return { error: applicationError.message };
  }

  const { error: organizationError } = await db
    .from("organizations")
    .update({ status: "inquiry_submitted" })
    .eq("id", organizationId);

  if (organizationError) {
    return { error: organizationError.message };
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

  return { applicationId: draftResult.applicationId };
}

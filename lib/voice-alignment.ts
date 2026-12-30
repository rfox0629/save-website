import "server-only";

import { headers } from "next/headers";
import { z } from "zod";

import { ForbiddenError } from "@/lib/access-error";
import { completeJson, extractJsonObject } from "@/lib/ai/openai";
import {
  changeAssessment,
  toAssessmentChangeError,
} from "@/lib/assessment-change";
import { buildActorSnapshot, toActorIdentity } from "@/lib/attribution";
import {
  assertNoDeclaredConflict,
  isClearOfConflict,
} from "@/lib/declarations";
import { requireReviewerMutationAccess } from "@/lib/review";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getInviteState,
  INVITE_EXPIRED_MESSAGE,
  isInviteExpired,
  VoiceAlignmentResponseError,
} from "@/lib/voice-alignment-invite";
import type {
  Applications,
  Database,
  Json,
  Organizations,
  VoiceAlignmentRequest,
  VoiceAlignmentResponse,
  VoiceAlignmentSummaryRecord,
} from "@/lib/supabase/types";

const MIN_EXTERNAL_RESPONSES = 2;
const MIN_INTERNAL_RESPONSES = 3;

export const voiceAlignmentRequestTypeSchema = z.enum(["internal", "external"]);

const createRequestSchema = z.object({
  relationship: z.string().max(120).optional(),
  requestType: voiceAlignmentRequestTypeSchema,
  respondentEmail: z.string().email("Enter a valid email address."),
  respondentName: z.string().min(2, "Respondent name is required."),
});

const sharedResponseFields = {
  relationship: z.string().min(2, "Relationship is required."),
  respondentEmail: z.string().email("Enter a valid email address."),
  respondentName: z.string().min(2, "Name is required."),
  yearsContextKnown: z
    .string()
    .min(1, "Years/context known is required.")
    .max(120, "Keep this under 120 characters."),
};

const internalResponseSchema = z
  .object({
    ...sharedResponseFields,
    boardOversightExplanation: z
      .string()
      .max(1200, "Keep your board explanation under 1,200 characters.")
      .nullish(),
    boardOversightRating: z.number().int().min(1).max(5).nullish(),
    concerns: z.string().max(1200).optional(),
    growthAreas: z.string().min(10, "Growth areas are required."),
    internalCulture: z
      .string()
      .min(10, "Internal culture feedback is required."),
    isBoardMember: z.boolean({
      error: "Say whether you serve on the organization's board.",
    }),
    leaderCharacter: z
      .string()
      .min(10, "Leader character feedback is required."),
    orgStrengths: z.string().min(10, "Organization strengths are required."),
    trustRecommendation: z.string().min(2, "Trust recommendation is required."),
  })
  // Board members also say whether they can challenge leadership (M-6).
  .superRefine((values, context) => {
    if (!values.isBoardMember) {
      return;
    }

    if (!values.boardOversightRating) {
      context.addIssue({
        code: "custom",
        message:
          "Rate how empowered you feel, as a board member, to challenge leadership.",
        path: ["boardOversightRating"],
      });
    }

    if ((values.boardOversightExplanation?.trim().length ?? 0) < 10) {
      context.addIssue({
        code: "custom",
        message: "Explain your board oversight rating.",
        path: ["boardOversightExplanation"],
      });
    }
  });

const externalResponseSchema = z.object({
  ...sharedResponseFields,
  additionalComments: z.string().max(1200).optional(),
  concernsInconsistencies: z
    .string()
    .min(10, "Concerns or inconsistencies are required."),
  orgLeaderDescription: z
    .string()
    .min(10, "Organization/leader description is required."),
  positiveObservations: z
    .string()
    .min(10, "Positive observations are required."),
  supportRecommendation: z
    .string()
    .min(2, "Support recommendation is required."),
});

const voiceAlignmentInsightSchema = z.object({
  alignment_insight: z.string(),
  alignment_status: z.enum([
    "aligned",
    "partially_aligned",
    "misaligned",
    "insufficient_data",
  ]),
  external_summary: z.object({
    concerns: z.array(z.string()),
    strengths: z.array(z.string()),
    themes: z.array(z.string()),
  }),
  follow_up_questions: z.array(z.string()),
  internal_summary: z.object({
    concerns: z.array(z.string()),
    strengths: z.array(z.string()),
    themes: z.array(z.string()),
  }),
});

type LoadedApplication = Pick<Applications, "id" | "organization_id"> & {
  organizations: Organizations | null;
};

export type VoiceAlignmentRequestType = z.infer<
  typeof voiceAlignmentRequestTypeSchema
>;
export type CreateVoiceAlignmentRequestInput = z.infer<
  typeof createRequestSchema
>;
export type InternalVoiceAlignmentResponseInput = z.infer<
  typeof internalResponseSchema
>;
export type ExternalVoiceAlignmentResponseInput = z.infer<
  typeof externalResponseSchema
>;
export type VoiceAlignmentInsight = z.infer<typeof voiceAlignmentInsightSchema>;

export type VoiceAlignmentCollectionStatus =
  | "Collecting Responses"
  | "Not Started"
  | "Ready for Summary";

export type VoiceAlignmentInvite = VoiceAlignmentRequest & {
  /** The link can no longer be answered (and was not). */
  expired: boolean;
  /** Whether an answer arrived. The answer itself stays on the server. */
  responded: boolean;
};

export type BoardOversightAnswer = {
  explanation: string;
  id: string;
  name: string;
  rating: number;
  role: string | null;
  submittedAt: string;
};

/** What board members said about challenging leadership (M-6). */
export type BoardOversight = {
  answerCount: number;
  /** This reader has declared themselves free of conflict. */
  mayReadAnswers: boolean;
};

export type VoiceAlignmentFinding = VoiceAlignmentInsight["alignment_status"];

export type StoredVoiceAlignmentInsight = {
  /** What a reviewer confirmed the responses show (P-2). */
  confirmation: {
    at: string;
    by: string;
    /** False once a newer synthesis stands in place of the one confirmed. */
    isCurrent: boolean;
    note: string | null;
    status: VoiceAlignmentFinding;
  } | null;
  generatedAt: string;
  id: string;
  /** The AI's suggestion. It is a finding only once a reviewer confirms it. */
  status: VoiceAlignmentFinding;
  summary: VoiceAlignmentInsight;
};

export type VoiceAlignmentSummary = {
  alignmentSummary: StoredVoiceAlignmentInsight | null;
  externalCount: number;
  internalCount: number;
  invites: VoiceAlignmentInvite[];
  status: VoiceAlignmentCollectionStatus;
};

export type GenerateVoiceAlignmentResult =
  | {
      externalCount: number;
      internalCount: number;
      state: "generated";
      summary: VoiceAlignmentInsight;
    }
  | {
      externalCount: number;
      internalCount: number;
      minimumExternal: number;
      minimumInternal: number;
      state: "insufficient_data";
      summary: null;
    };

export function getVoiceAlignmentStatus(
  internalCount: number,
  externalCount: number,
  requestCount = 0,
): VoiceAlignmentCollectionStatus {
  if (requestCount === 0 && internalCount === 0 && externalCount === 0) {
    return "Not Started";
  }

  if (
    internalCount >= MIN_INTERNAL_RESPONSES &&
    externalCount >= MIN_EXTERNAL_RESPONSES
  ) {
    return "Ready for Summary";
  }

  return "Collecting Responses";
}

/**
 * Origin used to build reference invitation links. Derived from the live
 * request so invitations never embed a localhost URL in production (the same
 * failure class as the magic-link Site URL bug). Falls back to the configured
 * site URL, then the production origin — never localhost.
 */
export function getRequestBaseUrl() {
  try {
    const headerList = headers();
    const origin = headerList.get("origin");
    if (origin) {
      return origin;
    }
    const protocol = headerList.get("x-forwarded-proto") ?? "https";
    const host = headerList.get("x-forwarded-host") ?? headerList.get("host");
    if (host) {
      return `${protocol}://${host}`;
    }
  } catch {
    // Not inside a request scope; fall through to configured origin.
  }

  return process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.savestandard.org";
}

function getBaseUrl() {
  return getRequestBaseUrl();
}

function compactValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return undefined;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  if (Array.isArray(value)) {
    const compacted = value
      .map((item) => compactValue(item))
      .filter((item): item is NonNullable<typeof item> => item !== undefined);

    return compacted.length > 0 ? compacted : undefined;
  }

  return value;
}

function compactRecord(record: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(record).flatMap(([key, value]) => {
      const compacted = compactValue(value);
      return compacted === undefined ? [] : [[key, compacted]];
    }),
  );
}

function buildOrganizationPayload(organization: Organizations | null) {
  if (!organization) {
    return undefined;
  }

  return compactRecord({
    dba_name: organization.dba_name,
    geographic_scope: organization.geographic_scope,
    legal_name: organization.legal_name,
    primary_focus: organization.primary_focus,
    website_url: organization.website_url,
    year_founded: organization.year_founded,
  });
}

// Board oversight answers are left out: reviewers compare them with the
// leadership's own answer themselves, and few enough people serve on a board
// that a synthesis could give one of them away.
function buildInternalResponsesPayload(responses: VoiceAlignmentResponse[]) {
  return responses.map((response) =>
    compactRecord({
      concerns: response.concerns,
      growth_areas: response.growth_areas,
      internal_culture: response.internal_culture,
      leader_character: response.leader_character,
      org_strengths: response.org_strengths,
      relationship: response.role_relationship,
      trust_recommendation: response.trust_recommendation,
      years_context_known: response.years_context_known,
    }),
  );
}

function buildExternalResponsesPayload(responses: VoiceAlignmentResponse[]) {
  return responses.map((response) =>
    compactRecord({
      additional_comments: response.additional_comments,
      concerns_inconsistencies: response.concerns_inconsistencies,
      org_leader_description: response.org_leader_description,
      positive_observations: response.positive_observations,
      relationship: response.role_relationship,
      support_recommendation: response.support_recommendation,
      years_context_known: response.years_context_known,
    }),
  );
}

function buildAlignmentPrompt(payload: Record<string, unknown>) {
  return `You are preparing a Voice Alignment summary for SAVE reviewers.

Analyze only the feedback provided below.
Do not make up facts.
Identify recurring themes that appear across responses, but be careful not to overstate weak evidence.
Distinguish internal perspectives from external perspectives.
Assess whether the two sets of perspectives appear aligned, partially aligned, or misaligned.
If evidence is limited or mixed, say so plainly.
Keep the output concise and reviewer-useful.

Return ONLY a valid JSON object with this exact structure:
{
  "internal_summary": {
    "themes": [],
    "strengths": [],
    "concerns": []
  },
  "external_summary": {
    "themes": [],
    "strengths": [],
    "concerns": []
  },
  "alignment_insight": "",
  "alignment_status": "aligned|partially_aligned|misaligned|insufficient_data",
  "follow_up_questions": []
}

Voice Alignment packet:
${JSON.stringify(payload, null, 2)}`;
}

function parseStoredAlignmentSummary(
  record: VoiceAlignmentSummaryRecord | null,
): StoredVoiceAlignmentInsight | null {
  if (!record) {
    return null;
  }

  try {
    return {
      confirmation:
        record.confirmed_status && record.confirmed_at
          ? {
              at: record.confirmed_at,
              by:
                record.confirmed_actor_name ??
                record.confirmed_actor_email ??
                "A SAVE reviewer",
              isCurrent: record.confirmed_generated_at === record.generated_at,
              note: record.confirmed_note,
              status: record.confirmed_status as VoiceAlignmentFinding,
            }
          : null,
      // As the database compares it when the status is confirmed.
      generatedAt: new Date(record.generated_at).toISOString(),
      id: record.id,
      status: record.status,
      summary: voiceAlignmentInsightSchema.parse(record.summary),
    };
  } catch {
    return null;
  }
}

export function parseVoiceAlignmentInsight(
  value: Json | null | undefined,
): VoiceAlignmentInsight | null {
  if (!value) {
    return null;
  }

  try {
    return voiceAlignmentInsightSchema.parse(value);
  } catch {
    return null;
  }
}

async function loadVoiceAlignmentGenerationData(applicationId: string) {
  const admin = createAdminClient();
  const { data: application } = await admin
    .from("applications")
    .select("id, organization_id, organizations(*)")
    .eq("id", applicationId)
    .maybeSingle();
  const resolvedApplication = application as LoadedApplication | null;

  if (!resolvedApplication?.organizations) {
    throw new Error("Application organization could not be loaded.");
  }

  const { data: responses } = await admin
    .from("voice_alignment_responses")
    .select("*")
    .eq("application_id", applicationId)
    .order("submitted_at", { ascending: false });

  const responseRows = (responses ?? []) as VoiceAlignmentResponse[];
  const internalResponses = responseRows.filter(
    (response) => response.request_type === "internal",
  );
  const externalResponses = responseRows.filter(
    (response) => response.request_type === "external",
  );

  return {
    application: resolvedApplication,
    externalResponses,
    internalResponses,
  };
}

export async function getVoiceAlignmentSummary(
  applicationId: string,
): Promise<VoiceAlignmentSummary> {
  const admin = createAdminClient();
  const [{ data: requests }, { data: responses }, { data: summaryRecord }] =
    await Promise.all([
      admin
        .from("voice_alignment_requests")
        .select("*")
        .eq("application_id", applicationId)
        .order("created_at", { ascending: false }),
      admin
        .from("voice_alignment_responses")
        .select("request_id, request_type")
        .eq("application_id", applicationId),
      admin
        .from("voice_alignment_summaries")
        .select("*")
        .eq("application_id", applicationId)
        .maybeSingle(),
    ]);

  const requestRows = (requests ?? []) as VoiceAlignmentRequest[];
  const responseRows = (responses ?? []) as Pick<
    VoiceAlignmentResponse,
    "request_id" | "request_type"
  >[];
  const respondedRequests = new Set(
    responseRows.map((response) => response.request_id),
  );
  const internalCount = responseRows.filter(
    (response) => response.request_type === "internal",
  ).length;
  const externalCount = responseRows.filter(
    (response) => response.request_type === "external",
  ).length;

  return {
    alignmentSummary: parseStoredAlignmentSummary(
      (summaryRecord as VoiceAlignmentSummaryRecord | null) ?? null,
    ),
    externalCount,
    internalCount,
    invites: requestRows.map((request) => {
      const responded = respondedRequests.has(request.id);

      return {
        ...request,
        expired: !responded && isInviteExpired(request.expires_at),
        responded,
      };
    }),
    status: getVoiceAlignmentStatus(
      internalCount,
      externalCount,
      requestRows.length,
    ),
  };
}

/**
 * How many board members answered, and whether this person may open what they
 * said. The answers themselves are read only on request (readBoardAnswers).
 */
export async function getBoardOversight(
  applicationId: string,
  userId: string | null,
): Promise<BoardOversight> {
  const admin = createAdminClient();
  const [{ count, error }, mayReadAnswers] = await Promise.all([
    admin
      .from("voice_alignment_responses")
      .select("id", { count: "exact", head: true })
      .eq("application_id", applicationId)
      .eq("is_board_member", true),
    userId ? isClearOfConflict(admin, applicationId, userId) : false,
  ]);

  if (error) {
    throw new Error("The board members' answers could not be read.");
  }

  return { answerCount: count ?? 0, mayReadAnswers };
}

/**
 * Board members' answers, for reviewers to compare with the leadership's own.
 * A member's answer may be about a leader who also works with SAVE, so it is
 * returned only to someone clear of any conflict on this assessment, and only
 * once the history shows that they opened it.
 */
export async function readBoardAnswers(
  applicationId: string,
): Promise<BoardOversightAnswer[]> {
  const { profile, user } = await requireReviewerMutationAccess();
  const admin = createAdminClient();

  if (!(await isClearOfConflict(admin, applicationId, user.id))) {
    throw new ForbiddenError(
      "Individual answers are shown only to staff who have declared no conflict of interest on this assessment.",
    );
  }

  const { data, error } = await admin
    .from("voice_alignment_responses")
    .select(
      "id, respondent_name, role_relationship, board_oversight_rating, board_oversight_explanation, submitted_at",
    )
    .eq("application_id", applicationId)
    .eq("is_board_member", true)
    .order("submitted_at", { ascending: true });

  if (error) {
    throw new Error("The board members' answers could not be read.");
  }

  const { error: recordError } = await admin.rpc("staff_record_access", {
    p_action: "voice_alignment_responses_viewed",
    p_actor: toActorIdentity(user, profile),
    p_application_id: applicationId,
    p_details: { board_answers: data.length },
  });

  if (recordError) {
    throw toAssessmentChangeError(recordError);
  }

  return data.map((answer) => ({
    explanation: answer.board_oversight_explanation ?? "",
    id: answer.id,
    name: answer.respondent_name,
    rating: answer.board_oversight_rating ?? 0,
    role: answer.role_relationship,
    submittedAt: answer.submitted_at,
  }));
}

export async function createVoiceAlignmentRequest(
  applicationId: string,
  input: CreateVoiceAlignmentRequestInput,
) {
  const { profile, user } = await requireReviewerMutationAccess();
  const admin = createAdminClient();
  await assertNoDeclaredConflict(admin, applicationId, user.id);
  const result = createRequestSchema.safeParse(input);

  if (!result.success) {
    throw new Error(result.error.issues[0]?.message);
  }

  const parsed = result.data;
  const { data: application } = await admin
    .from("applications")
    .select("id, organization_id")
    .eq("id", applicationId)
    .maybeSingle();
  const resolvedApplication = application as Pick<
    Applications,
    "id" | "organization_id"
  > | null;

  if (!resolvedApplication) {
    throw new Error("Application not found.");
  }

  const requestPayload: Database["public"]["Tables"]["voice_alignment_requests"]["Insert"] =
    {
      application_id: resolvedApplication.id,
      invited_by: user.id,
      ...buildActorSnapshot("invited", toActorIdentity(user, profile)),
      organization_id: resolvedApplication.organization_id,
      relationship: parsed.relationship?.trim() || null,
      request_type: parsed.requestType,
      respondent_email: parsed.respondentEmail,
      respondent_name: parsed.respondentName,
    };

  const requestQuery = admin.from("voice_alignment_requests");
  const { error, data } = await requestQuery
    .insert(requestPayload)
    .select("*")
    .single();

  if (error) {
    throw toAssessmentChangeError(error);
  }

  const request = data as VoiceAlignmentRequest;

  return {
    inviteUrl: `${getBaseUrl()}/voice-alignment/${request.invite_token}`,
    request,
  };
}

export async function getVoiceAlignmentInviteByToken(token: string) {
  const admin = createAdminClient();
  const { data: request } = await admin
    .from("voice_alignment_requests")
    .select("*")
    .eq("invite_token", token)
    .maybeSingle();
  const resolvedRequest = request as VoiceAlignmentRequest | null;

  if (!resolvedRequest) {
    return null;
  }

  const [{ data: application }, { data: organization }, { data: response }] =
    await Promise.all([
      admin
        .from("applications")
        .select("*")
        .eq("id", resolvedRequest.application_id)
        .maybeSingle(),
      admin
        .from("organizations")
        .select("*")
        .eq("id", resolvedRequest.organization_id)
        .maybeSingle(),
      admin
        .from("voice_alignment_responses")
        .select("*")
        .eq("request_id", resolvedRequest.id)
        .maybeSingle(),
    ]);

  return {
    application: application as Applications | null,
    organization: organization as Organizations | null,
    request: resolvedRequest,
    response: (response as VoiceAlignmentResponse | null) ?? null,
  };
}

export async function submitVoiceAlignmentResponse(
  token: string,
  input:
    | ExternalVoiceAlignmentResponseInput
    | InternalVoiceAlignmentResponseInput,
) {
  const invite = await getVoiceAlignmentInviteByToken(token);

  if (!invite?.request || !invite.organization || !invite.application) {
    throw new VoiceAlignmentResponseError(
      "not_found",
      "This invitation link is not valid.",
    );
  }

  const state = getInviteState(invite.request, Boolean(invite.response));

  if (state === "responded") {
    throw new VoiceAlignmentResponseError(
      "responded",
      "This feedback request has already been completed.",
    );
  }

  if (state === "expired") {
    throw new VoiceAlignmentResponseError("expired", INVITE_EXPIRED_MESSAGE);
  }

  const admin = createAdminClient();
  const isInternal = invite.request.request_type === "internal";
  const result = isInternal
    ? internalResponseSchema.safeParse(input)
    : externalResponseSchema.safeParse(input);

  if (!result.success) {
    throw new VoiceAlignmentResponseError(
      "invalid",
      result.error.issues[0]?.message ?? "Check your answers and try again.",
    );
  }

  const parsed = result.data;
  const boardMember = "isBoardMember" in parsed && parsed.isBoardMember;

  const payload = {
    additional_comments:
      "additionalComments" in parsed
        ? parsed.additionalComments?.trim() || null
        : null,
    application_id: invite.application.id,
    board_oversight_explanation: boardMember
      ? parsed.boardOversightExplanation?.trim() || null
      : null,
    board_oversight_rating: boardMember
      ? (parsed.boardOversightRating ?? null)
      : null,
    concerns: "concerns" in parsed ? parsed.concerns?.trim() || null : null,
    concerns_inconsistencies:
      "concernsInconsistencies" in parsed
        ? parsed.concernsInconsistencies
        : null,
    growth_areas: "growthAreas" in parsed ? parsed.growthAreas : null,
    internal_culture:
      "internalCulture" in parsed ? parsed.internalCulture : null,
    is_board_member: "isBoardMember" in parsed ? parsed.isBoardMember : null,
    leader_character:
      "leaderCharacter" in parsed ? parsed.leaderCharacter : null,
    org_leader_description:
      "orgLeaderDescription" in parsed ? parsed.orgLeaderDescription : null,
    org_strengths: "orgStrengths" in parsed ? parsed.orgStrengths : null,
    organization_id: invite.organization.id,
    positive_observations:
      "positiveObservations" in parsed ? parsed.positiveObservations : null,
    request_id: invite.request.id,
    request_type: invite.request.request_type,
    respondent_email: parsed.respondentEmail,
    respondent_name: parsed.respondentName,
    role_relationship: parsed.relationship,
    support_recommendation:
      "supportRecommendation" in parsed ? parsed.supportRecommendation : null,
    trust_recommendation:
      "trustRecommendation" in parsed ? parsed.trustRecommendation : null,
    years_context_known: parsed.yearsContextKnown,
  };

  const responseQuery = admin.from("voice_alignment_responses");
  const { error } = await responseQuery.insert(payload);

  if (error) {
    // The database refuses an expired invitation too, in case it expired
    // between the check above and this insert.
    if (error.message.includes("has expired")) {
      throw new VoiceAlignmentResponseError("expired", INVITE_EXPIRED_MESSAGE);
    }

    throw new Error(error.message);
  }

  const { error: requestError } = await admin
    .from("voice_alignment_requests")
    .update({
      responded_at: new Date().toISOString(),
      status: "responded",
    })
    .eq("id", invite.request.id);

  if (requestError) {
    throw new Error(requestError.message);
  }

  return { success: true };
}

/**
 * Asks the AI for a synthesis and saves it, in place of any earlier one (which
 * stays in the history). It is a staff aid: its status is a suggestion, so
 * saving it withdraws no approval. A reviewer reads it and confirms what the
 * responses show (confirmVoiceAlignmentStatus).
 */
export async function generateVoiceAlignmentSummary(
  applicationId: string,
): Promise<GenerateVoiceAlignmentResult> {
  const { user } = await requireReviewerMutationAccess();
  await assertNoDeclaredConflict(createAdminClient(), applicationId, user.id);

  const { application, externalResponses, internalResponses } =
    await loadVoiceAlignmentGenerationData(applicationId);

  if (
    internalResponses.length < MIN_INTERNAL_RESPONSES ||
    externalResponses.length < MIN_EXTERNAL_RESPONSES
  ) {
    return {
      externalCount: externalResponses.length,
      internalCount: internalResponses.length,
      minimumExternal: MIN_EXTERNAL_RESPONSES,
      minimumInternal: MIN_INTERNAL_RESPONSES,
      state: "insufficient_data",
      summary: null,
    };
  }

  const payload = compactRecord({
    organization: buildOrganizationPayload(application.organizations),
    response_counts: {
      external: externalResponses.length,
      internal: internalResponses.length,
    },
    external_responses: buildExternalResponsesPayload(externalResponses),
    internal_responses: buildInternalResponsesPayload(internalResponses),
  });

  const text = await completeJson(buildAlignmentPrompt(payload), 1200);

  if (!text) {
    throw new Error("The AI service did not return a voice alignment summary.");
  }

  let summary: VoiceAlignmentInsight;

  try {
    summary = voiceAlignmentInsightSchema.parse(
      JSON.parse(extractJsonObject(text)),
    );
  } catch {
    throw new Error(
      "The AI service returned invalid voice alignment summary JSON.",
    );
  }

  const { error } = await createAdminClient()
    .from("voice_alignment_summaries")
    .upsert(
      {
        application_id: applicationId,
        generated_at: new Date().toISOString(),
        organization_id: application.organization_id,
        status: summary.alignment_status,
        summary,
      },
      { onConflict: "application_id" },
    );

  if (error) {
    console.error("A Voice Alignment synthesis could not be saved", error);
    throw new Error("The synthesis could not be saved. Try again.");
  }

  return {
    externalCount: externalResponses.length,
    internalCount: internalResponses.length,
    state: "generated",
    summary,
  };
}

/**
 * Records what a reviewer concluded the responses show (decision P-2). It is
 * a material finding: a changed status withdraws a standing approval.
 */
export async function confirmVoiceAlignmentStatus(
  applicationId: string,
  input: { generatedAt: unknown; note: unknown; status: unknown },
) {
  const { profile, user } = await requireReviewerMutationAccess();
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const admin = createAdminClient();

  return changeAssessment(admin, applicationId, () => ({
    call: (plan) =>
      admin.rpc("voice_alignment_confirm_status", {
        p_actor: toActorIdentity(user, profile),
        p_application_id: applicationId,
        p_generated_at: text(input.generatedAt),
        p_note: text(input.note),
        p_plan: plan,
        p_status: text(input.status),
      }),
  }));
}

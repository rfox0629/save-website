import "server-only";

import {
  buildBriefDiligence,
  type BriefDiligenceItem,
} from "@/lib/brief-diligence";
import { hashBriefDocument } from "@/lib/brief-document-hash";
import { getOrganizationLocation } from "@/lib/brief-shared";
import { getRelationalDiligenceStatus } from "@/lib/diligence";
import {
  buildDonorBriefDocument,
  parseDonorBriefDocument,
  type BriefDocumentContent,
  type BriefDocumentContext,
  type DonorBriefDocument,
} from "@/lib/donor-brief-view";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Applications,
  BriefApprovalEvent,
  BriefVersion,
  DiligenceEngagement,
  DonorBrief,
  ExternalCheck,
  Json,
  Organizations,
  VoiceAlignmentSummaryRecord,
} from "@/lib/supabase/types";

/**
 * Brief versions and approval history (founder decision F-7).
 *
 * Every donor-facing version of a Brief is kept as a read-only snapshot of
 * exactly what donors would read, with its sha256. An approval names one
 * version; donors read that version and nothing else. Approvals, send-backs
 * and withdrawals are recorded as events. The database refuses any change to
 * either table, so the history cannot be rewritten.
 */

type AdminClient = ReturnType<typeof createAdminClient>;

export type ActorIdentity = {
  email: string | null;
  id: string;
  name: string | null;
};

/**
 * Reads what the "Diligence on record" panel may claim for an application:
 * counts only, so no record content leaves this function. Returns null when any
 * read fails, so the panel is left out rather than showing a wrong answer.
 */
export async function loadBriefDiligence(
  admin: AdminClient,
  application: Applications,
  brief: Pick<DonorBrief, "approved_by"> | null,
): Promise<BriefDiligenceItem[] | null> {
  const applicationId = application.id;
  const count = { count: "exact", head: true } as const;
  const results = await Promise.all([
    admin
      .from("inquiry_events")
      .select("id", count)
      .eq("application_id", applicationId)
      .eq("kind", "approved"),
    admin
      .from("scores")
      .select("id", count)
      .eq("application_id", applicationId),
    admin
      .from("risk_flags")
      .select("id", count)
      .eq("application_id", applicationId)
      .eq("resolved", false),
    admin
      .from("documents")
      .select("id", count)
      .eq("application_id", applicationId),
    admin
      .from("documents")
      .select("id", count)
      .eq("application_id", applicationId)
      .eq("reviewed", false),
    admin
      .from("external_checks")
      .select("id", count)
      .eq("application_id", applicationId),
    admin
      .from("reviewer_notes")
      .select("id", count)
      .eq("application_id", applicationId),
  ]);
  const vetting = await admin
    .from("vetting_responses")
    .select("submitted_at")
    .eq("application_id", applicationId)
    .maybeSingle();

  if (vetting.error || results.some((result) => result.error)) {
    return null;
  }

  const [
    inquiryApprovals,
    scores,
    unresolvedFlags,
    documents,
    unreviewedDocuments,
    externalChecks,
    reviewerNotes,
  ] = results.map((result) => result.count ?? 0);

  return buildBriefDiligence({
    applicationStatus: application.status ?? null,
    briefApproved: Boolean(brief?.approved_by),
    completeApplicationSubmittedAt: vetting.data?.submitted_at ?? null,
    decisionRecorded: Boolean(application.decision),
    documentCount: documents,
    externalCheckCount: externalChecks,
    inquiryApprovalRecorded: inquiryApprovals > 0,
    reviewerNoteCount: reviewerNotes,
    scoreCount: scores,
    unresolvedRiskFlagCount: unresolvedFlags,
    unreviewedDocumentCount: unreviewedDocuments,
  });
}

/**
 * Everything around the author's words that a Brief shows: the organization's
 * facts, the external checks, the diligence on record, the in-person rule and
 * the Voice Alignment status. Null if the organization cannot be read.
 */
export async function loadBriefDocumentContext(
  admin: AdminClient,
  application: Applications,
  brief: Pick<DonorBrief, "approved_by"> | null,
): Promise<BriefDocumentContext | null> {
  const [
    { data: organization },
    { data: checks },
    { data: engagements },
    { data: voiceAlignment },
    diligence,
  ] = await Promise.all([
    admin
      .from("organizations")
      .select("*")
      .eq("id", application.organization_id)
      .maybeSingle(),
    admin
      .from("external_checks")
      .select("checked_at, checked_by, raw_result, source, status")
      .eq("application_id", application.id)
      .order("checked_at", { ascending: false }),
    admin
      .from("diligence_engagements")
      .select("*")
      .eq("application_id", application.id),
    admin
      .from("voice_alignment_summaries")
      .select("status")
      .eq("application_id", application.id)
      .maybeSingle(),
    loadBriefDiligence(admin, application, brief),
  ]);
  const org = organization as Organizations | null;

  if (!org) {
    return null;
  }

  const relational = getRelationalDiligenceStatus(
    (engagements ?? []) as DiligenceEngagement[],
    application,
  );

  return {
    checks: (
      (checks ?? []) as Array<
        Pick<
          ExternalCheck,
          "checked_at" | "checked_by" | "raw_result" | "source" | "status"
        >
      >
    ).map(({ checked_by, ...check }) => ({
      ...check,
      recorded_by_reviewer: checked_by !== null,
    })),
    diligence,
    organization: {
      focus: org.primary_focus ?? [],
      founded: org.year_founded ?? null,
      location: getOrganizationLocation(org),
      name: org.legal_name,
    },
    relationalDiligence: {
      exception: relational.exception,
      met: relational.met,
    },
    voiceAlignmentStatus:
      (voiceAlignment as Pick<VoiceAlignmentSummaryRecord, "status"> | null)
        ?.status ?? null,
  };
}

export function toBriefDocumentContent(
  brief: Pick<
    DonorBrief,
    | "cautions"
    | "commendations"
    | "generated_at"
    | "headline"
    | "include_voice_alignment"
    | "ministry_description"
    | "rationale"
    | "recommendation_level"
    | "voice_alignment_statement"
  >,
): BriefDocumentContent {
  return {
    cautions: brief.cautions,
    commendations: brief.commendations,
    generated_at: brief.generated_at,
    headline: brief.headline,
    include_voice_alignment: brief.include_voice_alignment,
    ministry_description: brief.ministry_description,
    rationale: brief.rationale,
    recommendation_level: brief.recommendation_level,
    voice_alignment_statement: brief.voice_alignment_statement,
  };
}

/** The Brief as it stands now, and its hash. Null if it cannot be built. */
export async function buildLiveBriefDocument(
  admin: AdminClient,
  application: Applications,
  brief: DonorBrief,
  /** Build the Brief as it WILL read once this Voice Alignment status is saved. */
  overrides?: {
    voiceAlignmentStatus?: BriefDocumentContext["voiceAlignmentStatus"];
  },
): Promise<{ document: DonorBriefDocument; hash: string } | null> {
  const loaded = await loadBriefDocumentContext(admin, application, brief);

  if (!loaded) {
    return null;
  }

  const context =
    overrides && "voiceAlignmentStatus" in overrides
      ? {
          ...loaded,
          voiceAlignmentStatus: overrides.voiceAlignmentStatus ?? null,
        }
      : loaded;

  const document = buildDonorBriefDocument(
    context,
    toBriefDocumentContent(brief),
  );

  return { document, hash: hashBriefDocument(document) };
}

export async function getLatestBriefVersion(
  admin: AdminClient,
  briefId: string,
): Promise<BriefVersion | null> {
  const { data, error } = await admin
    .from("brief_versions")
    .select("*")
    .eq("brief_id", briefId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(
      `The Brief's version history could not be read. ${error.message}`,
    );
  }

  return (data as BriefVersion | null) ?? null;
}

/**
 * The version holding exactly this document: the latest one if it already
 * matches, otherwise a new version. Never changes an existing version.
 */
export async function ensureBriefVersion(params: {
  actor: ActorIdentity | null;
  admin: AdminClient;
  brief: Pick<DonorBrief, "application_id" | "id">;
  document: DonorBriefDocument;
  hash: string;
  reason: string;
}): Promise<BriefVersion> {
  const latest = await getLatestBriefVersion(params.admin, params.brief.id);

  if (latest && latest.content_hash === params.hash) {
    return latest;
  }

  const { data, error } = await params.admin
    .from("brief_versions")
    .insert({
      application_id: params.brief.application_id,
      brief_id: params.brief.id,
      content: params.document as unknown as Json,
      content_hash: params.hash,
      created_actor_email: params.actor?.email ?? null,
      created_actor_name: params.actor?.name ?? null,
      created_by: params.actor?.id ?? null,
      reason: params.reason,
      version: (latest?.version ?? 0) + 1,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(
      `The Brief version could not be recorded, so nothing was changed. ${error?.message ?? ""}`.trim(),
    );
  }

  return data as BriefVersion;
}

/**
 * Approve, send back and withdraw each change the Brief and write its
 * permanent history event in ONE database transaction (the brief_* functions
 * in supabase/migrations/20261211130000_atomic_brief_review_actions.sql). If
 * the history write fails, the Brief is left exactly as it was: there is
 * never an approval, send-back or withdrawal without its history record.
 */
export class ReviewActionError extends Error {}

/**
 * The Brief changed (a newer version was recorded) between reading it and
 * acting on it. Nothing was changed; the caller reloads and tries again.
 */
export class BriefChangedError extends Error {}

const BRIEF_CHANGED_PATTERN = /The Brief changed while/;

export async function approveBriefAtomically(params: {
  actor: ActorIdentity;
  admin: AdminClient;
  briefId: string;
  expectedHash: string;
  versionId: string;
}) {
  const { error } = await params.admin.rpc("brief_approve", {
    p_actor_email: params.actor.email,
    p_actor_id: params.actor.id,
    p_actor_name: params.actor.name,
    p_brief_id: params.briefId,
    p_expected_hash: params.expectedHash,
    p_version_id: params.versionId,
  });

  if (error) {
    if (BRIEF_CHANGED_PATTERN.test(error.message)) {
      throw new BriefChangedError(
        "The Brief changed while it was being reviewed. Nothing was approved; reload it and review the new version.",
      );
    }
    throw new ReviewActionError(
      `The approval was not recorded, and the Brief is unchanged. ${error.message}`,
    );
  }
}

export async function sendBriefBackAtomically(params: {
  actor: ActorIdentity;
  admin: AdminClient;
  briefId: string;
  note: string;
  versionId: string;
}) {
  const { error } = await params.admin.rpc("brief_send_back", {
    p_actor_email: params.actor.email,
    p_actor_id: params.actor.id,
    p_actor_name: params.actor.name,
    p_brief_id: params.briefId,
    p_note: params.note,
    p_version_id: params.versionId,
  });

  if (error) {
    throw new ReviewActionError(
      `The send-back was not recorded, and the Brief is unchanged. ${error.message}`,
    );
  }
}

/** Null actor = the system (an automatic withdrawal after a material change). */
export async function withdrawBriefApprovalAtomically(params: {
  actor: ActorIdentity | null;
  admin: AdminClient;
  briefId: string;
  reason: string;
}): Promise<{ revoked: boolean; wasPublished: boolean }> {
  const { data, error } = await params.admin.rpc("brief_withdraw_approval", {
    p_actor_email: params.actor?.email ?? null,
    p_actor_id: params.actor?.id ?? null,
    p_actor_name: params.actor?.name ?? null,
    p_brief_id: params.briefId,
    p_reason: params.reason,
  });

  if (error) {
    throw new ReviewActionError(
      `The approval could not be withdrawn, so nothing was changed. ${error.message}`,
    );
  }

  const result = (data ?? {}) as { revoked?: boolean; was_published?: boolean };

  return {
    revoked: Boolean(result.revoked),
    wasPublished: Boolean(result.was_published),
  };
}

/** The donor-facing and publication fields an author's save may change. */
export type BriefEditFields = Partial<
  Pick<
    DonorBrief,
    | "cautions"
    | "commendations"
    | "generated_actor_email"
    | "generated_actor_id"
    | "generated_actor_name"
    | "generated_at"
    | "generated_by"
    | "headline"
    | "include_voice_alignment"
    | "ministry_description"
    | "pdf_path"
    | "published"
    | "published_at"
    | "recommendation_level"
    | "slug"
    | "voice_alignment_statement"
  >
>;

export type AtomicChangeResult = {
  revoked: boolean;
  versionId: string | null;
  wasPublished: boolean;
};

/**
 * Saves an author's edit, records its version and withdraws an approval that
 * no longer names the latest version, in ONE transaction (brief_save_edit in
 * supabase/migrations/20261212120000_voice_alignment_atomic_and_latest_version.sql).
 * `document` and `hash` are the Brief as donors would read it after the edit,
 * built on `expectedVersionId` (the latest version read). If another change
 * recorded a version in between, nothing is saved (BriefChangedError).
 */
export async function saveBriefEditAtomically(params: {
  actor: ActorIdentity | null;
  admin: AdminClient;
  briefId: string;
  document: DonorBriefDocument;
  expectedVersionId: string | null;
  fields: BriefEditFields;
  hash: string;
  reason: string;
}): Promise<AtomicChangeResult & { version: number | null }> {
  const { data, error } = await params.admin.rpc("brief_save_edit", {
    p_actor_email: params.actor?.email ?? null,
    p_actor_id: params.actor?.id ?? null,
    p_actor_name: params.actor?.name ?? null,
    p_brief_id: params.briefId,
    p_document: params.document as unknown as Json,
    p_expected_version_id: params.expectedVersionId,
    p_fields: params.fields as unknown as Json,
    p_hash: params.hash,
    p_reason: params.reason,
  });

  if (error) {
    if (BRIEF_CHANGED_PATTERN.test(error.message)) {
      throw new BriefChangedError(
        "The Brief changed while it was being saved. Nothing was saved; reload it and try again.",
      );
    }
    throw new ReviewActionError(
      `The Brief was not saved, and nothing was changed. ${error.message}`,
    );
  }

  const result = (data ?? {}) as {
    revoked?: boolean;
    version?: number;
    version_id?: string;
    was_published?: boolean;
  };

  return {
    revoked: Boolean(result.revoked),
    version: result.version ?? null,
    versionId: result.version_id ?? null,
    wasPublished: Boolean(result.was_published),
  };
}

/**
 * Saves a Voice Alignment synthesis, records the Brief version it produces and
 * withdraws the approval when the status changed (founder decision F-7), in
 * ONE transaction (voice_alignment_record_summary). The AI call happens before
 * this, outside the transaction. If the withdrawal or its history event
 * fails, the synthesis is not saved either.
 */
export async function recordVoiceAlignmentSummaryAtomically(params: {
  admin: AdminClient;
  applicationId: string;
  brief: {
    document: DonorBriefDocument;
    hash: string;
    id: string;
    expectedVersionId: string | null;
  } | null;
  status: string;
  summary: Json;
}): Promise<
  AtomicChangeResult & { previousStatus: string | null; statusChanged: boolean }
> {
  const { data, error } = await params.admin.rpc(
    "voice_alignment_record_summary",
    {
      p_application_id: params.applicationId,
      p_brief_id: params.brief?.id ?? null,
      p_document: (params.brief?.document ?? null) as unknown as Json | null,
      p_expected_version_id: params.brief?.expectedVersionId ?? null,
      p_hash: params.brief?.hash ?? null,
      p_status: params.status,
      p_summary: params.summary,
    },
  );

  if (error) {
    if (BRIEF_CHANGED_PATTERN.test(error.message)) {
      throw new BriefChangedError(
        "The Brief changed while the synthesis was being saved. Nothing was saved; try again.",
      );
    }
    throw new ReviewActionError(
      `The Voice Alignment synthesis was not saved, and the Brief is unchanged. ${error.message}`,
    );
  }

  const result = (data ?? {}) as {
    previous_status?: string | null;
    revoked?: boolean;
    status_changed?: boolean;
    version_id?: string | null;
    was_published?: boolean;
  };

  return {
    previousStatus: result.previous_status ?? null,
    revoked: Boolean(result.revoked),
    statusChanged: Boolean(result.status_changed),
    versionId: result.version_id ?? null,
    wasPublished: Boolean(result.was_published),
  };
}

/**
 * What donors read: the approved version's snapshot, and only when the Brief
 * is published, approved and names that version. Anything else, including a
 * snapshot whose hash no longer matches its content, returns null, so every
 * donor view fails closed.
 */
export async function getApprovedBriefDocument(
  admin: AdminClient,
  brief: Pick<
    DonorBrief,
    "approved_by" | "approved_version_id" | "id" | "published"
  >,
): Promise<{ document: DonorBriefDocument; version: BriefVersion } | null> {
  if (!brief.published || !brief.approved_by || !brief.approved_version_id) {
    return null;
  }

  const { data } = await admin
    .from("brief_versions")
    .select("*")
    .eq("id", brief.approved_version_id)
    .maybeSingle();
  const version = data as BriefVersion | null;

  if (!version || version.brief_id !== brief.id) {
    return null;
  }

  const document = parseDonorBriefDocument(version.content);

  if (!document || hashBriefDocument(document) !== version.content_hash) {
    return null;
  }

  return { document, version };
}

export type BriefHistoryEntry = {
  at: string;
  by: string;
  event: BriefApprovalEvent["event"] | "saved";
  reason: string | null;
  version: number | null;
};

export type BriefHistory = {
  entries: BriefHistoryEntry[];
  versions: Array<{
    createdAt: string;
    document: DonorBriefDocument | null;
    hash: string;
    id: string;
    version: number;
  }>;
};

/** Staff only: every version and every approval event, newest first. */
export async function getBriefHistory(
  admin: AdminClient,
  briefId: string,
): Promise<BriefHistory> {
  const [{ data: versions }, { data: events }] = await Promise.all([
    admin
      .from("brief_versions")
      .select("*")
      .eq("brief_id", briefId)
      .order("version", { ascending: false }),
    admin
      .from("brief_approval_events")
      .select("*")
      .eq("brief_id", briefId)
      .order("created_at", { ascending: false }),
  ]);
  const versionRows = (versions ?? []) as BriefVersion[];
  const numberById = new Map(versionRows.map((row) => [row.id, row.version]));
  const entries: BriefHistoryEntry[] = [
    ...((events ?? []) as BriefApprovalEvent[]).map((event) => ({
      at: event.created_at,
      by: event.actor_id
        ? (event.actor_name ?? event.actor_email ?? "A SAVE reviewer")
        : "System",
      event: event.event,
      reason: event.reason,
      version: event.version_id
        ? (numberById.get(event.version_id) ?? null)
        : null,
    })),
    ...versionRows.map((row) => ({
      at: row.created_at,
      by: row.created_by
        ? (row.created_actor_name ??
          row.created_actor_email ??
          "A SAVE reviewer")
        : "System",
      event: "saved" as const,
      reason: row.reason,
      version: row.version,
    })),
  ].sort((left, right) => Date.parse(right.at) - Date.parse(left.at));

  return {
    entries,
    versions: versionRows.map((row) => ({
      createdAt: row.created_at,
      document: parseDonorBriefDocument(row.content),
      hash: row.content_hash,
      id: row.id,
      version: row.version,
    })),
  };
}

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  getAssessmentStage,
  getBriefProgress,
  getVoiceAlignmentProgress,
  type AssessmentStagePosition,
} from "@/lib/assessment-stages";
import { buildActorSnapshot, toActorIdentity } from "@/lib/attribution";
import { revokeBriefApprovalForMaterialChange } from "@/lib/brief-approval";
import {
  getVoiceAlignmentSummary,
  type VoiceAlignmentSummary,
} from "@/lib/voice-alignment";
import { buildStatusUpdate } from "@/lib/cycle-year";
import { requireClearDeclaration } from "@/lib/declarations";
import { isEvaluationStalled } from "@/lib/evaluation-run";
import {
  SCORE_RANGE_FILTERS,
  scoreIndicatedLevel,
  scoreTone,
} from "@/lib/recommendation-thresholds";
import { CATEGORY_MAX_POINTS, parseScoreOverride } from "@/lib/score-override";
import {
  assertInquirySubmitted,
  isBlockedInquiryTransition,
  planInquiryAction,
  type InquiryAction,
} from "@/lib/inquiry-workflow";
import {
  selectInquiryForApplication,
  type InquiryQueryBuilder,
} from "@/lib/staff-inquiry";
import {
  selectVettingForApplication,
  type VettingQueryBuilder,
} from "@/lib/staff-vetting";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type {
  Applications,
  Database,
  Document,
  DonorBrief,
  ExternalCheck,
  Organizations,
  Profile,
  ReviewerNote,
  RiskFlag,
  Score,
  ScoreComponent,
} from "@/lib/supabase/types";

type ApplicationStatus = Applications["status"];
type FlagSeverity = RiskFlag["severity"];

export type ReviewerOption = {
  email: string;
  id: string;
  role: Profile["role"];
};

export type DashboardFilters = {
  flagSeverity?: string;
  scoreRange?: string;
  status?: string;
};

export type DashboardApplicationRow = {
  /**
   * The Complete Application was submitted but never evaluated: its run failed
   * to start or stopped before scoring (see `isEvaluationStalled`).
   */
  evaluationStalled: boolean;
  /** The ministry's latest inquiry submission or resubmission, if any. */
  latestSubmittedAt: string | null;
  application: Applications;
  assignedReviewer: string | null;
  /** Unresolved risk flags only. */
  flagCount: number;
  highestSeverity: FlagSeverity | null;
  latestScore: Score | null;
  organization: Organizations;
  /** Where the application stands in the five stages (M-9). */
  stage: AssessmentStagePosition;
};

export type DashboardData = {
  filters: DashboardFilters;
  rows: DashboardApplicationRow[];
  summary: {
    approved: number;
    pendingInquiry: number;
    total: number;
    underReview: number;
  };
};

export type ApplicationDetailData = {
  application: Applications;
  assignedReviewer: string | null;
  brief: DonorBrief | null;
  /** Email of the second reviewer who approved the brief, when there is one. */
  briefApproverEmail: string | null;
  documents: Array<
    Document & {
      signedUrl: string | null;
      uploadedByEmail: string | null;
    }
  >;
  externalChecks: ExternalCheck[];
  flags: RiskFlag[];
  /**
   * False when the ministry has not submitted vetting answers. The scoring
   * engine cannot run without them, so the workspace uses this to explain why
   * rather than starting a pipeline that will fail out of sight.
   */
  hasVettingResponse: boolean;
  /**
   * The ministry's submitted inquiry, read from the canonical record. Staff
   * review what the ministry actually submitted — never a copy of it, and
   * never the AI summary standing in for it.
   */
  inquiry: Database["public"]["Tables"]["inquiry_responses"]["Row"] | null;
  latestScore: Score | null;
  /**
   * The ministry's submitted Complete Application, read from the canonical
   * record so reviewers read what the ministry actually submitted.
   */
  vetting: Database["public"]["Tables"]["vetting_responses"]["Row"] | null;
  organization: Organizations;
  reviewerOptions: ReviewerOption[];
  scoreComponents: ScoreComponent[];
  scoreRecommendation: string;
  scoreSegments: {
    color: string;
    max: number;
    score: number;
  }[];
  scoreSummary: {
    doctrine: number;
    external: number;
    financial: number;
    fruit: number;
    governance: number;
    leadership: number;
    max: number;
    total: number;
  };
  notes: Array<
    ReviewerNote & {
      reviewerEmail: string | null;
    }
  >;
  voiceAlignment: VoiceAlignmentSummary;
};

const SCORE_SEGMENT_COLORS = [
  "#C09A45",
  "#4C7D9B",
  "#6B8A5C",
  "#B76E4B",
  "#8F6BB3",
  "#3E9C8F",
] as const;

const EXTERNAL_CHECK_SOURCES = [
  "irs_teos",
  "form_990",
  "charity_navigator",
  "candid",
  "website",
  "news_search",
  "ecfa_search",
  "references",
] as const;

export function getExternalCheckSources() {
  return [...EXTERNAL_CHECK_SOURCES];
}

export function getExternalCheckLabel(source: string) {
  if (source.startsWith("form_990_")) {
    return `Form 990 ${source.replace("form_990_", "")}`;
  }

  const labels: Record<string, string> = {
    "990_analysis": "990 Analysis",
    bylaws_analysis: "Bylaws Analysis",
    candid: "Candid",
    charity_navigator: "Charity Navigator",
    doctrinal_analysis: "Doctrinal Analysis",
    ecfa_search: "ECFA",
    form_990: "Form 990",
    irs_teos: "IRS TEOS",
    news_search: "News Search",
    references: "References",
    website: "Website",
  };

  return (
    labels[source] ??
    source
      .split("_")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}

function severityRank(severity: FlagSeverity) {
  switch (severity) {
    case "hard_stop":
      return 4;
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
    default:
      return 0;
  }
}

function getHighestSeverity(flags: RiskFlag[]) {
  if (flags.length === 0) {
    return null;
  }

  return (
    [...flags].sort(
      (left, right) =>
        severityRank(right.severity) - severityRank(left.severity),
    )[0]?.severity ?? null
  );
}

function matchesScoreRange(score: number | null, range?: string) {
  if (!range || range === "all") {
    return true;
  }

  if (range === "unscored") {
    return scoreIndicatedLevel(score) === null;
  }

  // One bucket per level, from the single threshold module (decision M-2).
  if (range in SCORE_RANGE_FILTERS) {
    return (
      scoreIndicatedLevel(score) ===
      SCORE_RANGE_FILTERS[range as keyof typeof SCORE_RANGE_FILTERS]
    );
  }

  return true;
}

function matchesFlagSeverity(severity: FlagSeverity | null, filter?: string) {
  if (!filter || filter === "all") {
    return true;
  }

  if (filter === "any") {
    return severity !== null;
  }

  return severity === filter;
}

/**
 * Statuses that only SAVE's formal decision may set. `hard_stop` is excluded:
 * it is a scoring outcome the pipeline records, not a judgement a person makes
 * in this form.
 */
export const DECISION_OWNED_STATUSES = new Set(["approved", "declined"]);

export function getStatusLabel(status: string) {
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function getStatusPillClass(status: string) {
  if (status === "approved") {
    return "border-blue-400/20 bg-blue-400/10 text-blue-200";
  }

  if (status === "under_review" || status === "inquiry_approved") {
    return "border-sky-400/20 bg-sky-400/10 text-sky-200";
  }

  if (status === "declined" || status === "hard_stop") {
    return "border-rose-400/20 bg-rose-400/10 text-rose-200";
  }

  if (status === "more_info_requested") {
    return "border-amber-400/20 bg-amber-400/10 text-amber-200";
  }

  return "border-white/10 bg-white/5 text-slate-200";
}

export function getScoreTone(score: number | null) {
  switch (scoreTone(score)) {
    case "sage":
      return "text-blue-300";
    case "brass":
      return "text-sky-300";
    case "clay":
      return "text-amber-300";
    case "risk":
      return "text-rose-300";
    default:
      return "text-slate-300";
  }
}

export function getSeverityClass(severity: FlagSeverity) {
  if (severity === "hard_stop") {
    return "border-rose-500/30 bg-rose-500/15 text-rose-200";
  }

  if (severity === "high") {
    return "border-orange-400/30 bg-orange-400/15 text-orange-200";
  }

  if (severity === "medium") {
    return "border-amber-400/30 bg-amber-400/15 text-amber-200";
  }

  return "border-slate-300/20 bg-slate-300/10 text-slate-200";
}

/**
 * What the score alone indicates, for staff. It is never an official
 * recommendation: that is the level in the independently approved SAVE Brief
 * (decisions M-1, M-2). A hard stop is a staff flag the reviewer must address.
 */
export function getRecommendationLevel(score: Score | null) {
  if (!score) {
    return "Not scored";
  }

  if (score.is_hard_stop) {
    return "Hard stop";
  }

  return scoreIndicatedLevel(score.total_score) ?? "Not scored";
}

async function getCurrentProfile() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return null;
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, role, organization_id, deactivated_at, display_name")
    .eq("id", user.id)
    .maybeSingle();

  return {
    profile: (profile as Profile | null) ?? null,
    user,
  };
}

function isDeactivated(profile: unknown) {
  return Boolean(
    (profile as { deactivated_at?: string | null } | null)?.deactivated_at,
  );
}

export async function requireReviewerPageAccess() {
  const context = await getCurrentProfile();

  if (!context?.user) {
    redirect("/login");
  }

  if (!context.profile) {
    redirect("/access-pending");
  }

  if (isDeactivated(context.profile)) {
    redirect("/access-pending");
  }

  if (context.profile.role === "ministry") {
    redirect("/portal");
  }

  if (context.profile.role !== "admin" && context.profile.role !== "reviewer") {
    redirect("/login");
  }

  return context;
}

export async function requireAdminPageAccess() {
  const context = await getCurrentProfile();

  if (!context?.user) {
    redirect("/login");
  }

  if (!context.profile) {
    redirect("/access-pending");
  }

  if (isDeactivated(context.profile)) {
    redirect("/access-pending");
  }

  if (context.profile.role === "ministry") {
    redirect("/portal");
  }

  if (context.profile.role === "donor") {
    redirect("/donors");
  }

  if (context.profile.role !== "admin") {
    redirect("/dashboard");
  }

  return context;
}

export async function requireReviewerMutationAccess() {
  const context = await getCurrentProfile();

  if (!context?.user) {
    throw new Error("Unauthorized");
  }

  // Deactivation withdraws staff capability while keeping the identity, so a
  // session that outlives offboarding cannot still act as staff.
  if (isDeactivated(context.profile)) {
    throw new Error("Forbidden");
  }

  if (
    context.profile?.role !== "admin" &&
    context.profile?.role !== "reviewer"
  ) {
    throw new Error("Forbidden");
  }

  return context;
}

async function getUserEmailMap(userIds: string[]) {
  const admin = createAdminClient();
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  const entries = await Promise.all(
    uniqueIds.map(async (id) => {
      const { data } = await admin.auth.admin.getUserById(id);
      return [id, data.user?.email ?? null] as const;
    }),
  );

  return new Map(entries);
}

export async function getReviewerOptions() {
  const admin = createAdminClient();
  const { data: profiles } = await admin
    .from("profiles")
    .select("id, role")
    .in("role", ["admin", "reviewer"])
    .order("role", { ascending: true });
  const reviewerProfiles = (profiles ?? []) as Pick<Profile, "id" | "role">[];
  const emailMap = await getUserEmailMap(
    reviewerProfiles.map((item) => item.id),
  );

  return reviewerProfiles
    .map((profile) => ({
      email: emailMap.get(profile.id) ?? "Unknown reviewer",
      id: profile.id,
      role: profile.role,
    }))
    .sort((left, right) => left.email.localeCompare(right.email));
}

export async function getDashboardData(
  filters: DashboardFilters,
): Promise<DashboardData> {
  await requireReviewerPageAccess();

  const admin = createAdminClient();
  const [
    { data: applications },
    { data: organizations },
    { data: scores },
    { data: flags },
  ] = await Promise.all([
    admin
      .from("applications")
      .select("*")
      .order("created_at", { ascending: false }),
    admin.from("organizations").select("*"),
    admin
      .from("scores")
      .select("*")
      .order("calculated_at", { ascending: false }),
    admin.from("risk_flags").select("*"),
  ]);

  // Staff ageing runs from the ministry's latest submission, so the queue needs
  // each application's submission timestamp rather than its creation date.
  const [
    { data: submissions },
    { data: vettingSubmissions },
    { data: voiceAlignmentRows },
    { data: briefRows },
  ] = await Promise.all([
    admin.from("inquiry_responses").select("application_id, submitted_at"),
    admin.from("vetting_responses").select("application_id, submitted_at"),
    admin
      .from("voice_alignment_summaries")
      .select("application_id, status")
      .order("generated_at", { ascending: true }),
    admin
      .from("donor_briefs")
      .select("application_id, approved_by, published")
      .order("generated_at", { ascending: true }),
  ]);
  // Oldest first, so the latest row for an application is the one kept.
  const voiceAlignmentStatusMap = new Map(
    (
      (voiceAlignmentRows ?? []) as Array<{
        application_id: string;
        status: string;
      }>
    ).map((row) => [row.application_id, row.status]),
  );
  const briefMap = new Map(
    (
      (briefRows ?? []) as Array<{
        application_id: string;
        approved_by: string | null;
        published: boolean | null;
      }>
    ).map((row) => [row.application_id, row]),
  );
  const submittedAtMap = new Map(
    (
      (submissions ?? []) as Array<{
        application_id: string;
        submitted_at: string | null;
      }>
    ).map((row) => [row.application_id, row.submitted_at]),
  );
  const vettingSubmittedAtMap = new Map(
    (
      (vettingSubmissions ?? []) as Array<{
        application_id: string;
        submitted_at: string | null;
      }>
    ).map((row) => [row.application_id, row.submitted_at]),
  );

  const applicationRows = (applications ?? []) as Applications[];
  const organizationRows = (organizations ?? []) as Organizations[];
  const scoreRows = (scores ?? []) as Score[];
  const flagRows = (flags ?? []) as RiskFlag[];

  const organizationMap = new Map(
    organizationRows.map((organization) => [organization.id, organization]),
  );

  const latestScoreMap = new Map<string, Score>();
  for (const score of scoreRows) {
    if (!latestScoreMap.has(score.application_id)) {
      latestScoreMap.set(score.application_id, score);
    }
  }

  const flagsByApplication = flagRows.reduce<Map<string, RiskFlag[]>>(
    (map, flag) => {
      const current = map.get(flag.application_id) ?? [];
      current.push(flag);
      map.set(flag.application_id, current);
      return map;
    },
    new Map(),
  );

  const assignedReviewerIds = organizationRows
    .map((organization) => organization.assigned_reviewer_id)
    .filter((value): value is string => Boolean(value));
  const reviewerEmailMap = await getUserEmailMap(assignedReviewerIds);

  const rows = applicationRows
    .map<DashboardApplicationRow | null>((application) => {
      const organization = organizationMap.get(application.organization_id);

      if (!organization) {
        return null;
      }

      // Decision F-6: staff see open flags only. A resolved flag stays in the
      // application's history but is no longer something to act on.
      const appFlags = (flagsByApplication.get(application.id) ?? []).filter(
        (flag) => !flag.resolved,
      );
      const latestScore = latestScoreMap.get(application.id) ?? null;
      const highestSeverity = getHighestSeverity(appFlags);

      return {
        application,
        assignedReviewer: organization.assigned_reviewer_id
          ? (reviewerEmailMap.get(organization.assigned_reviewer_id) ?? null)
          : null,
        evaluationStalled: isEvaluationStalled({
          latestScoreCalculatedAt: latestScore?.calculated_at,
          status: application.status,
          vettingSubmittedAt: vettingSubmittedAtMap.get(application.id),
        }),
        flagCount: appFlags.length,
        highestSeverity,
        latestScore,
        latestSubmittedAt: submittedAtMap.get(application.id) ?? null,
        organization,
        stage: getAssessmentStage({
          brief: getBriefProgress(briefMap.get(application.id) ?? null),
          status: application.status,
          voiceAlignment: getVoiceAlignmentProgress(
            voiceAlignmentStatusMap.get(application.id),
          ),
        }),
      };
    })
    .filter((row): row is DashboardApplicationRow => row !== null)
    .filter((row) =>
      filters.status && filters.status !== "all"
        ? row.application.status === filters.status
        : true,
    )
    .filter((row) =>
      matchesScoreRange(
        row.latestScore?.total_score ?? null,
        filters.scoreRange,
      ),
    )
    .filter((row) =>
      matchesFlagSeverity(row.highestSeverity, filters.flagSeverity),
    );

  const summary = {
    approved: applicationRows.filter((item) => item.status === "approved")
      .length,
    pendingInquiry: applicationRows.filter(
      (item) => item.status === "inquiry_submitted",
    ).length,
    total: applicationRows.length,
    underReview: applicationRows.filter(
      (item) => item.status === "under_review",
    ).length,
  };

  return {
    filters,
    rows,
    summary,
  };
}

export async function getApplicationDetail(
  applicationId: string,
): Promise<ApplicationDetailData> {
  await requireReviewerPageAccess();

  const admin = createAdminClient();
  const { data: application } = await admin
    .from("applications")
    .select("*")
    .eq("id", applicationId)
    .maybeSingle();
  const resolvedApplication = application as Applications | null;

  if (!resolvedApplication) {
    redirect("/dashboard");
  }

  const [
    { data: organization },
    { data: scores },
    { data: flags },
    { data: documents },
    { data: externalChecks },
    { data: notes },
    { data: brief },
    voiceAlignment,
  ] = await Promise.all([
    admin
      .from("organizations")
      .select("*")
      .eq("id", resolvedApplication.organization_id)
      .maybeSingle(),
    admin
      .from("scores")
      .select("*")
      .eq("application_id", applicationId)
      .order("calculated_at", { ascending: false }),
    admin.from("risk_flags").select("*").eq("application_id", applicationId),
    admin
      .from("documents")
      .select("*")
      .eq("application_id", applicationId)
      .order("uploaded_at", { ascending: false }),
    admin
      .from("external_checks")
      .select("*")
      .eq("application_id", applicationId)
      .order("checked_at", { ascending: false }),
    admin
      .from("reviewer_notes")
      .select("*")
      .eq("application_id", applicationId)
      .order("created_at", { ascending: false }),
    admin
      .from("donor_briefs")
      .select("*")
      .eq("application_id", applicationId)
      .order("generated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    getVoiceAlignmentSummary(applicationId),
  ]);

  const resolvedOrganization = organization as Organizations | null;

  if (!resolvedOrganization) {
    redirect("/dashboard");
  }

  // Scoped to this application, so one ministry's inquiry can never be shown
  // against another's assessment. The scoping itself is covered by tests around
  // `selectInquiryForApplication`; the cast is only to reach that tested seam.
  const { data: inquiryResponse } = await selectInquiryForApplication(
    (table) => admin.from(table as "inquiry_responses") as InquiryQueryBuilder,
    applicationId,
  );

  // The full row, scoped to this application, so reviewers can read the
  // ministry's Complete Application rather than only learn that one exists.
  const { data: vettingResponse } = await selectVettingForApplication(
    (table) => admin.from(table as "vetting_responses") as VettingQueryBuilder,
    applicationId,
  );

  const latestScore = ((scores ?? []) as Score[])[0] ?? null;
  const scoreComponents = latestScore
    ? (((
        await admin
          .from("score_components")
          .select("*")
          .eq("score_id", latestScore.id)
          .order("category", { ascending: true })
      ).data ?? []) as ScoreComponent[])
    : [];

  const resolvedFlags = ((flags ?? []) as RiskFlag[]).sort(
    (left, right) => severityRank(right.severity) - severityRank(left.severity),
  );
  const resolvedDocuments = (documents ?? []) as Document[];
  const resolvedExternalChecks = (externalChecks ?? []) as ExternalCheck[];
  const resolvedNotes = (notes ?? []) as ReviewerNote[];
  const resolvedBrief = (brief as DonorBrief | null) ?? null;

  const reviewerOptions = await getReviewerOptions();
  const actorEmailMap = await getUserEmailMap([
    ...resolvedNotes
      .map((note) => note.reviewer_id)
      .filter((value): value is string => Boolean(value)),
    ...resolvedDocuments
      .map((document) => document.uploaded_by)
      .filter((value): value is string => Boolean(value)),
    ...(resolvedOrganization.assigned_reviewer_id
      ? [resolvedOrganization.assigned_reviewer_id]
      : []),
    ...(resolvedBrief?.approved_by ? [resolvedBrief.approved_by] : []),
  ]);

  const signedDocuments = await Promise.all(
    resolvedDocuments.map(async (document) => {
      const { data } = await admin.storage
        .from("ministry-documents")
        .createSignedUrl(document.storage_path, 60 * 30);

      return {
        ...document,
        signedUrl: data?.signedUrl ?? null,
        uploadedByEmail: document.uploaded_by
          ? (actorEmailMap.get(document.uploaded_by) ?? null)
          : null,
      };
    }),
  );

  const scoreSummary = {
    doctrine: latestScore?.doctrine_score ?? 0,
    external: latestScore?.external_trust_score ?? 0,
    financial: latestScore?.financial_score ?? 0,
    fruit: latestScore?.fruit_score ?? 0,
    governance: latestScore?.governance_score ?? 0,
    leadership: latestScore?.leadership_score ?? 0,
    max: 100,
    total: latestScore?.total_score ?? 0,
  };

  return {
    application: resolvedApplication,
    assignedReviewer: resolvedOrganization.assigned_reviewer_id
      ? (actorEmailMap.get(resolvedOrganization.assigned_reviewer_id) ?? null)
      : null,
    brief: resolvedBrief,
    briefApproverEmail: resolvedBrief?.approved_by
      ? (actorEmailMap.get(resolvedBrief.approved_by) ?? null)
      : null,
    documents: signedDocuments,
    externalChecks: [
      ...resolvedExternalChecks,
      ...EXTERNAL_CHECK_SOURCES.filter(
        (source) =>
          !resolvedExternalChecks.some((check) => check.source === source),
      ).map((source) => ({
        application_id: applicationId,
        checked_actor_email: null,
        checked_actor_id: null,
        checked_actor_name: null,
        checked_at: "",
        checked_by: null,
        id: "",
        raw_result: {},
        score_impact: null,
        source,
        status: "pending",
        summary: null,
      })),
    ],
    flags: resolvedFlags,
    hasVettingResponse: Boolean(vettingResponse),
    inquiry: (inquiryResponse as ApplicationDetailData["inquiry"]) ?? null,
    latestScore,
    notes: resolvedNotes.map((note) => ({
      ...note,
      // The live identity resolves the reviewer while they are still here. Once
      // it is gone the immutable snapshot still says who wrote the note, so the
      // attribution reaches the reviewer rather than stopping at the database.
      reviewerEmail:
        (note.reviewer_id ? actorEmailMap.get(note.reviewer_id) : null) ??
        note.reviewer_actor_email ??
        null,
    })),
    organization: resolvedOrganization,
    reviewerOptions,
    scoreComponents,
    scoreRecommendation: getRecommendationLevel(latestScore),
    scoreSegments: [
      {
        color: SCORE_SEGMENT_COLORS[0],
        max: CATEGORY_MAX_POINTS.leadership,
        score: scoreSummary.leadership,
      },
      {
        color: SCORE_SEGMENT_COLORS[1],
        max: CATEGORY_MAX_POINTS.doctrine,
        score: scoreSummary.doctrine,
      },
      {
        color: SCORE_SEGMENT_COLORS[2],
        max: CATEGORY_MAX_POINTS.governance,
        score: scoreSummary.governance,
      },
      {
        color: SCORE_SEGMENT_COLORS[3],
        max: CATEGORY_MAX_POINTS.financial,
        score: scoreSummary.financial,
      },
      {
        color: SCORE_SEGMENT_COLORS[4],
        max: CATEGORY_MAX_POINTS.fruit,
        score: scoreSummary.fruit,
      },
      {
        color: SCORE_SEGMENT_COLORS[5],
        max: CATEGORY_MAX_POINTS.external,
        score: scoreSummary.external,
      },
    ],
    scoreSummary,
    vetting: (vettingResponse as ApplicationDetailData["vetting"]) ?? null,
    voiceAlignment,
  };
}

async function getLatestScoreOrThrow(applicationId: string) {
  const admin = createAdminClient();
  const { data: scores } = await admin
    .from("scores")
    .select("*")
    .eq("application_id", applicationId)
    .order("calculated_at", { ascending: false })
    .limit(1);
  const score = ((scores ?? []) as Score[])[0];

  if (!score) {
    throw new Error("No score found for this application.");
  }

  return score;
}

function revalidateReviewPaths(applicationId: string) {
  revalidatePath("/dashboard");
  revalidatePath(`/applications/${applicationId}`);
}

export async function updateApplicationStatus(params: {
  applicationId: string;
  status: ApplicationStatus;
}) {
  await requireReviewerMutationAccess();
  const admin = createAdminClient();
  const db = admin;

  // Advancing an inquiry into assessment is the one transition that assigns the
  // SAVE assessment cycle year. Reading the current value first means an
  // application that already carries one keeps it through every later status
  // change, including a re-advance or a status correction.
  const { data: existingApplication } = await admin
    .from("applications")
    .select("cycle_year")
    .eq("id", params.applicationId)
    .maybeSingle();

  const existingCycleYear =
    (existingApplication as Pick<Applications, "cycle_year"> | null)
      ?.cycle_year ?? null;

  // An inquiry leaves its stage through the inquiry actions, never by picking a
  // later status here — `inquiry_approved` is the required gateway into
  // assessment. Enforced server-side, so hiding options is not what protects it.
  const { data: statusRow } = await admin
    .from("applications")
    .select("status")
    .eq("id", params.applicationId)
    .maybeSingle();
  const currentStatus =
    (statusRow as Pick<Applications, "status"> | null)?.status ?? null;

  if (isBlockedInquiryTransition(currentStatus, params.status)) {
    throw new Error(
      "An inquiry must be approved before it can move into assessment. Use the inquiry actions to approve, request more information, or decline.",
    );
  }

  // `approved` and `declined` are outcomes of SAVE's formal decision, not
  // stages a reviewer moves through. They are written by the decision action,
  // which requires an independently approved brief and an administrator. A
  // dropdown must not be able to stand in for that.
  if (DECISION_OWNED_STATUSES.has(params.status)) {
    throw new Error(
      "Approving or declining an assessment is a formal SAVE decision, not a status change. Record it in the decision section, which requires an approved donor brief.",
    );
  }

  const { error } = await db
    .from("applications")
    .update(buildStatusUpdate(params.status, existingCycleYear))
    .eq("id", params.applicationId);

  if (error) {
    throw new Error(error.message);
  }

  revalidateReviewPaths(params.applicationId);
}

/**
 * The inquiry stage's three staff actions. Each records what SAVE decided in
 * `inquiry_events`, which is append-only: a later request, approval or decline
 * never overwrites the evidence of an earlier one.
 */
export async function recordInquiryDecision(params: {
  action: InquiryAction;
  applicationId: string;
  declaration?: unknown;
  ministryMessage?: string | null;
  staffNote?: string | null;
}) {
  const { profile, user } = await requireReviewerMutationAccess();
  const admin = createAdminClient();
  const db = admin;

  const { data: application } = await admin
    .from("applications")
    .select("cycle_year, status")
    .eq("id", params.applicationId)
    .maybeSingle();
  const resolvedApplication = application as Pick<
    Applications,
    "cycle_year" | "status"
  > | null;

  if (!resolvedApplication) {
    throw new Error("This application could not be found.");
  }

  // Throws with a reviewer-readable message when the action does not apply.
  const plan = planInquiryAction(resolvedApplication.status, params.action, {
    ministryMessage: params.ministryMessage,
    staffNote: params.staffNote,
  });

  // Nothing to decide until the ministry has actually submitted its inquiry.
  const { data: inquiry, error: inquiryError } = await admin
    .from("inquiry_responses")
    .select("submitted_at")
    .eq("application_id", params.applicationId)
    .maybeSingle();

  if (inquiryError) {
    throw new Error(inquiryError.message);
  }

  assertInquirySubmitted(
    (inquiry as { submitted_at: string | null } | null)?.submitted_at,
  );

  // Approving the inquiry opens the assessment: the assessment lead declares
  // any conflict of interest first, every time.
  if (params.action === "approve") {
    await requireClearDeclaration({
      admin,
      applicationId: params.applicationId,
      applicationStatus: resolvedApplication.status,
      declaration: params.declaration,
      everyTime: true,
      profile,
      role: "assessment_lead",
      stage: "inquiry_approval",
      user,
    });
  }

  const { error: statusError } = await db
    .from("applications")
    .update(buildStatusUpdate(plan.status, resolvedApplication.cycle_year))
    .eq("id", params.applicationId);

  if (statusError) {
    throw new Error(statusError.message);
  }

  const { error: eventError } = await db.from("inquiry_events").insert({
    actor_id: user.id,
    actor_snapshot_email: toActorIdentity(user, profile).email,
    actor_snapshot_id: user.id,
    actor_snapshot_name: toActorIdentity(user, profile).name,
    application_id: params.applicationId,
    kind: plan.eventKind,
    ministry_message: plan.ministryMessage,
    staff_note: plan.staffNote,
  });

  if (eventError) {
    throw new Error(eventError.message);
  }

  revalidatePath("/portal");
  revalidateReviewPaths(params.applicationId);
}

export async function assignReviewer(params: {
  applicationId: string;
  reviewerId: string;
}) {
  await requireReviewerMutationAccess();
  const admin = createAdminClient();
  const db = admin;
  const { data: application } = await admin
    .from("applications")
    .select("organization_id")
    .eq("id", params.applicationId)
    .maybeSingle();

  const organizationId = (
    application as Pick<Applications, "organization_id"> | null
  )?.organization_id;

  if (!organizationId) {
    throw new Error("Application organization could not be found.");
  }

  const { error } = await db
    .from("organizations")
    .update({ assigned_reviewer_id: params.reviewerId })
    .eq("id", organizationId);

  if (error) {
    throw new Error(error.message);
  }

  revalidateReviewPaths(params.applicationId);
}

export async function overrideCategoryScore(params: {
  applicationId: string;
  category: unknown;
  note: string;
  score: unknown;
}) {
  const { profile, user } = await requireReviewerMutationAccess();
  // Checked here, on the server, rather than trusted from the form: every
  // caller (route, server action) reaches the database through this function.
  const { category, score } = parseScoreOverride(params);
  const admin = createAdminClient();
  const db = admin;
  const latestScore = await getLatestScoreOrThrow(params.applicationId);

  const fieldMap = {
    doctrine: "doctrine_score",
    external: "external_trust_score",
    financial: "financial_score",
    fruit: "fruit_score",
    governance: "governance_score",
    leadership: "leadership_score",
  } as const;
  const scoreField = fieldMap[category];
  const currentTotals = {
    doctrine: latestScore.doctrine_score ?? 0,
    external: latestScore.external_trust_score ?? 0,
    financial: latestScore.financial_score ?? 0,
    fruit: latestScore.fruit_score ?? 0,
    governance: latestScore.governance_score ?? 0,
    leadership: latestScore.leadership_score ?? 0,
  };
  currentTotals[category] = score;

  // Withdraw any approval FIRST, atomically with its history event. If that
  // fails, the change below is not made; if the change then fails, the Brief
  // is merely withdrawn, which is the safe side.
  // A score override moves the composite, which informs the recommendation
  // level, so it is a material change: any standing second-reviewer
  // approval is revoked and must be sought again.
  await revokeBriefApprovalForMaterialChange(
    params.applicationId,
    `the ${category} score is being overridden`,
  );

  const { error } = await db
    .from("scores")
    .update({
      [scoreField]: score,
      override_by: user.id,
      ...buildActorSnapshot("override", toActorIdentity(user, profile)),
      override_notes: `[${category}] ${params.note}`,
      total_score:
        currentTotals.leadership +
        currentTotals.doctrine +
        currentTotals.governance +
        currentTotals.financial +
        currentTotals.fruit +
        currentTotals.external,
    })
    .eq("id", latestScore.id);

  if (error) {
    throw new Error(error.message);
  }

  revalidateReviewPaths(params.applicationId);
}

export async function resolveRiskFlag(params: {
  applicationId: string;
  flagId: string;
  resolutionNotes: string;
}) {
  const { profile, user } = await requireReviewerMutationAccess();
  const admin = createAdminClient();
  const db = admin;

  const { error } = await db
    .from("risk_flags")
    .update({
      resolution_notes: params.resolutionNotes,
      resolved: true,
      resolved_at: new Date().toISOString(),
      resolved_by: user.id,
      ...buildActorSnapshot("resolved", toActorIdentity(user, profile)),
    })
    .eq("id", params.flagId)
    .eq("application_id", params.applicationId);

  if (error) {
    throw new Error(error.message);
  }

  revalidateReviewPaths(params.applicationId);
}

export async function markDocumentReviewed(params: {
  applicationId: string;
  documentId: string;
  reviewed: boolean;
}) {
  const { profile, user } = await requireReviewerMutationAccess();
  const admin = createAdminClient();
  const db = admin;

  const { error } = await db
    .from("documents")
    .update({
      reviewed: params.reviewed,
      reviewer_id: params.reviewed ? user.id : null,
      // Un-reviewing clears the attribution too: it records who reviewed the
      // document, and after this nobody has.
      ...(params.reviewed
        ? buildActorSnapshot("reviewer", toActorIdentity(user, profile))
        : {
            reviewer_actor_email: null,
            reviewer_actor_id: null,
            reviewer_actor_name: null,
          }),
    })
    .eq("id", params.documentId)
    .eq("application_id", params.applicationId);

  if (error) {
    throw new Error(error.message);
  }

  revalidateReviewPaths(params.applicationId);
}

export async function saveExternalCheck(params: {
  applicationId: string;
  checkId?: string;
  note?: string;
  rawResult?: Database["public"]["Tables"]["external_checks"]["Row"]["raw_result"];
  scoreImpact?: number | null;
  source: string;
  status: string;
  summary: string;
}) {
  const { profile, user } = await requireReviewerMutationAccess();
  const admin = createAdminClient();
  const db = admin;
  const { data: existing } = await admin
    .from("external_checks")
    .select("*")
    .eq("application_id", params.applicationId)
    .eq(params.checkId ? "id" : "source", params.checkId ?? params.source)
    .order("checked_at", { ascending: false })
    .limit(1);
  const existingRow = ((existing ?? []) as ExternalCheck[])[0] ?? null;
  const existingRawResult =
    existingRow?.raw_result &&
    typeof existingRow.raw_result === "object" &&
    !Array.isArray(existingRow.raw_result)
      ? (existingRow.raw_result as Record<string, unknown>)
      : {};

  const payload: Database["public"]["Tables"]["external_checks"]["Insert"] = {
    application_id: params.applicationId,
    checked_at: new Date().toISOString(),
    checked_by: user.id,
    ...buildActorSnapshot("checked", toActorIdentity(user, profile)),
    raw_result: {
      ...existingRawResult,
      ...(params.rawResult &&
      typeof params.rawResult === "object" &&
      !Array.isArray(params.rawResult)
        ? params.rawResult
        : {}),
      ...(params.note?.trim()
        ? {
            reviewer_override: {
              note: params.note.trim(),
              overridden_at: new Date().toISOString(),
              overridden_by: user.id,
            },
          }
        : {}),
    },
    score_impact: params.scoreImpact ?? null,
    source: params.source,
    status: params.status,
    summary: params.summary,
  };

  // Withdraw any approval FIRST, atomically with its history event. If that
  // fails, the change below is not made; if the change then fails, the Brief
  // is merely withdrawn, which is the safe side.
  // External Signals on a published Brief come from these checks, so a
  // changed check after approval is a material change (review item N23).
  await revokeBriefApprovalForMaterialChange(
    params.applicationId,
    `the ${params.source} external check is being changed`,
  );

  const query = existingRow?.id
    ? db.from("external_checks").update(payload).eq("id", existingRow.id)
    : db.from("external_checks").insert(payload);

  const { error } = await query;

  if (error) {
    throw new Error(error.message);
  }

  revalidateReviewPaths(params.applicationId);
}

export async function createReviewerNote(params: {
  applicationId: string;
  /**
   * A note is internal unless a reviewer deliberately writes it for the
   * ministry. Defaulting to internal keeps an unconsidered note private.
   */
  ministryFacing?: boolean;
  note: string;
  section: string;
}) {
  const { profile, user } = await requireReviewerMutationAccess();
  const admin = createAdminClient();
  const db = admin;

  const { error } = await db.from("reviewer_notes").insert({
    application_id: params.applicationId,
    is_internal: params.ministryFacing !== true,
    note: params.note,
    reviewer_id: user.id,
    section: params.section,
    // The note outlives the reviewer: the live id resolves them today, the
    // snapshot says who wrote it once they have gone.
    ...buildActorSnapshot("reviewer", toActorIdentity(user, profile)),
  });

  if (error) {
    throw new Error(error.message);
  }

  revalidateReviewPaths(params.applicationId);
}

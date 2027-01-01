import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { ForbiddenError } from "@/lib/access-error";
import {
  getAssessmentStage,
  getBriefProgress,
  getVoiceAlignmentProgress,
  type AssessmentStagePosition,
} from "@/lib/assessment-stages";
import {
  AssessmentChangeError,
  changeAssessment,
  revalidateAssessment,
  toAssessmentChangeError,
} from "@/lib/assessment-change";
import { toActorIdentity } from "@/lib/attribution";
import { sortChecks, withRecord } from "@/lib/brief-document-inputs";
import {
  getVoiceAlignmentSummary,
  type VoiceAlignmentSummary,
} from "@/lib/voice-alignment";
import { resolveCycleYear } from "@/lib/cycle-year";
import {
  assertNoDeclaredConflict,
  getConflictedApplications,
  hasAuthorDeclaration,
  takeDeclaration,
} from "@/lib/declarations";
import { SAVE_DECISION_LABEL, type SaveDecision } from "@/lib/decision-shared";
import { isEvaluationStalled } from "@/lib/evaluation-run";
import {
  SCORE_RANGE_FILTERS,
  scoreIndicatedLevel,
  scoreTone,
} from "@/lib/recommendation-thresholds";
import { CATEGORY_MAX_POINTS, parseScoreOverride } from "@/lib/score-override";
import {
  assertInquirySubmitted,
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
import {
  getSignedInProfile,
  getStaffAccessPath,
  STAFF_STEP_MESSAGE,
} from "@/lib/staff-session";
import { createAdminClient } from "@/lib/supabase/admin";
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
  /** A colleague has to approve or send back a proposal to decline it. */
  declineProposed: boolean;
  /** This person declared a conflict, so its score and flags are left out. */
  isConflicted: boolean;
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
  /** The signed-in reviewer wrote any of the brief, so cannot approve it. */
  isBriefAuthor: boolean;
  documents: Array<
    Document & {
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
  /** The ministry's own accounts, only once SAVE has declined it. */
  portalEmails: string[];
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

export function getStatusLabel(status: string) {
  // A completed assessment can be Not Recommended, so it is never "Approved".
  if (status in SAVE_DECISION_LABEL) {
    return SAVE_DECISION_LABEL[status as SaveDecision];
  }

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

function isDeactivated(profile: unknown) {
  return Boolean(
    (profile as { deactivated_at?: string | null } | null)?.deactivated_at,
  );
}

export async function requireReviewerPageAccess() {
  const context = await getSignedInProfile();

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

  if (context.staffStep) {
    redirect(getStaffAccessPath());
  }

  return context;
}

/**
 * Staff access to one ministry's assessment. Whoever declared a conflict of
 * interest gets the page that says so, and what they can still do, in place of
 * every page that shows any of it.
 */
export async function requireAssessmentPageAccess(applicationId: string) {
  const context = await requireReviewerPageAccess();
  const conflicts = await getConflictedApplications(
    createAdminClient(),
    context.user.id,
  );

  if (conflicts.has(applicationId)) {
    redirect(`/applications/${applicationId}/conflict`);
  }

  return context;
}

/** What someone with a declared conflict is still shown: who has it now. */
export async function getConflictPageData(applicationId: string) {
  const { user } = await requireReviewerPageAccess();
  const admin = createAdminClient();
  const conflicts = await getConflictedApplications(admin, user.id);

  if (!conflicts.has(applicationId)) {
    redirect(`/applications/${applicationId}`);
  }

  const [{ data: application }, { data: brief }, reviewers] = await Promise.all(
    [
      admin
        .from("applications")
        .select(
          "id, status, organization:organizations!inner(legal_name, assigned_reviewer_id)",
        )
        .eq("id", applicationId)
        .maybeSingle(),
      admin
        .from("donor_briefs")
        .select("approved_by, published")
        .eq("application_id", applicationId)
        .maybeSingle(),
      getReviewerOptions(),
    ],
  );

  if (!application) {
    redirect("/dashboard");
  }

  const organization = application.organization as unknown as {
    assigned_reviewer_id: string | null;
    legal_name: string;
  };

  return {
    applicationId,
    assignedReviewer:
      reviewers.find(({ id }) => id === organization.assigned_reviewer_id)
        ?.email ?? null,
    isApproved: Boolean(brief?.approved_by),
    isPublished: Boolean(brief?.published),
    organizationName: organization.legal_name,
    reviewers: reviewers.filter(({ id }) => id !== user.id),
    status: application.status,
  };
}

export async function requireAdminPageAccess() {
  const context = await getSignedInProfile();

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

  if (context.staffStep) {
    redirect(getStaffAccessPath());
  }

  return context;
}

export async function requireReviewerMutationAccess() {
  const context = await getSignedInProfile();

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

  // A password alone is not enough to act as staff.
  if (context.staffStep) {
    throw new ForbiddenError(STAFF_STEP_MESSAGE[context.staffStep]);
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
    .is("deactivated_at", null)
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
  const { user } = await requireReviewerPageAccess();

  const admin = createAdminClient();
  const conflicts = await getConflictedApplications(admin, user.id);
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
    { data: declineRows },
  ] = await Promise.all([
    admin.from("inquiry_responses").select("application_id, submitted_at"),
    admin.from("vetting_responses").select("application_id, submitted_at"),
    admin
      .from("voice_alignment_summaries")
      .select("application_id, confirmed_status"),
    admin
      .from("donor_briefs")
      .select("application_id, approved_by, published")
      .order("generated_at", { ascending: true }),
    admin
      .from("decline_proposals")
      .select("application_id")
      .is("outcome", null),
  ]);
  const declineProposed = new Set(
    (declineRows ?? []).map((row) => row.application_id),
  );
  const voiceAlignmentStatusMap = new Map(
    (voiceAlignmentRows ?? []).map((row) => [
      row.application_id,
      row.confirmed_status,
    ]),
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
  // Of an assessment closed to this person, the queue shows that it exists and
  // who has it. Its score and flags are left out before anything is filtered.
  const isOpen = (row: { application_id: string }) =>
    !conflicts.has(row.application_id);
  const scoreRows = ((scores ?? []) as Score[]).filter(isOpen);
  const flagRows = ((flags ?? []) as RiskFlag[]).filter(isOpen);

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
        evaluationStalled:
          !conflicts.has(application.id) &&
          isEvaluationStalled({
            latestScoreCalculatedAt: latestScore?.calculated_at,
            status: application.status,
            vettingSubmittedAt: vettingSubmittedAtMap.get(application.id),
          }),
        declineProposed:
          !conflicts.has(application.id) && declineProposed.has(application.id),
        isConflicted: conflicts.has(application.id),
        flagCount: appFlags.length,
        highestSeverity,
        latestScore,
        latestSubmittedAt: submittedAtMap.get(application.id) ?? null,
        organization,
        stage: getAssessmentStage({
          brief: getBriefProgress(
            briefMap.get(application.id) ?? null,
            application.decision_date,
          ),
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

const DECLINED_STATUSES = new Set(["declined", "inquiry_rejected"]);

export async function getApplicationDetail(
  applicationId: string,
): Promise<ApplicationDetailData> {
  const { user } = await requireAssessmentPageAccess(applicationId);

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
    declaredAsAuthor,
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
    hasAuthorDeclaration(admin, applicationId, user.id),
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

  // Whom to tell once SAVE has declined: the ministry's own accounts.
  const { data: portalAccounts } = DECLINED_STATUSES.has(
    resolvedApplication.status,
  )
    ? await admin
        .from("profiles")
        .select("id")
        .eq("organization_id", resolvedOrganization.id)
        .eq("role", "ministry")
        .is("deactivated_at", null)
    : { data: [] };
  const portalEmails = Array.from(
    (
      await getUserEmailMap((portalAccounts ?? []).map(({ id }) => id))
    ).values(),
  ).filter((email): email is string => Boolean(email));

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
    isBriefAuthor:
      resolvedBrief !== null &&
      (resolvedBrief.generated_by === user.id || declaredAsAuthor),
    documents: resolvedDocuments.map((document) => ({
      ...document,
      uploadedByEmail: document.uploaded_by
        ? (actorEmailMap.get(document.uploaded_by) ?? null)
        : null,
    })),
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
    portalEmails,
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

/** The signed-in staff member, as the database functions record them. */
async function requireStaffActor() {
  const { profile, user } = await requireReviewerMutationAccess();

  return { actor: toActorIdentity(user, profile), profile, user };
}

/**
 * Moves an application between assessment stages by hand. The inquiry stage is
 * left only through the inquiry actions, and a decision is recorded only by
 * the decision action: the database refuses both here, whatever a form offers.
 */
export async function updateApplicationStatus(params: {
  applicationId: string;
  /** The status the person was looking at. */
  expectedStatus: unknown;
  status: unknown;
}) {
  const { actor } = await requireStaffActor();
  const admin = createAdminClient();
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const status = text(params.status);

  await changeAssessment(admin, params.applicationId, (inputs) => ({
    call: (plan) =>
      admin.rpc("application_set_status", {
        p_actor: actor,
        p_application_id: params.applicationId,
        p_expected_status: text(params.expectedStatus),
        p_plan: plan,
        p_status: status,
      }),
    inputs: withRecord(inputs, { application_status: status }),
  }));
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
  const { actor, profile, user } = await requireStaffActor();
  const admin = createAdminClient();
  const { data: application } = await admin
    .from("applications")
    .select("status, inquiry_responses(submitted_at)")
    .eq("id", params.applicationId)
    .maybeSingle();

  if (!application) {
    throw new AssessmentChangeError(
      "This application could not be found.",
      404,
    );
  }

  // Throws with a reviewer-readable message when the action does not apply.
  const plan = planInquiryAction(application.status, params.action, {
    ministryMessage: params.ministryMessage,
    staffNote: params.staffNote,
  });

  // Nothing to decide until the ministry has actually submitted its inquiry.
  assertInquirySubmitted(application.inquiry_responses?.submitted_at);

  // Approving the inquiry opens the assessment: the assessment lead declares
  // any conflict of interest first, every time.
  const declaration =
    params.action === "approve"
      ? await takeDeclaration({
          admin,
          applicationId: params.applicationId,
          declaration: params.declaration,
          profile,
          required: true,
          role: "assessment_lead",
          stage: "inquiry_approval",
          user,
        })
      : null;

  await changeAssessment(admin, params.applicationId, (inputs) => ({
    call: (briefPlan) =>
      admin.rpc("inquiry_decide", {
        p_action: params.action,
        p_actor: actor,
        p_application_id: params.applicationId,
        p_cycle_year: resolveCycleYear(),
        p_declaration: declaration,
        p_ministry_message: plan.ministryMessage,
        p_plan: briefPlan,
        p_staff_note: plan.staffNote,
      }),
    inputs: withRecord(inputs, {
      application_status: plan.status,
      inquiry_approved:
        inputs.record.inquiry_approved || params.action === "approve",
    }),
  }));

  revalidatePath("/portal");
}

export async function assignReviewer(params: {
  applicationId: string;
  reviewerId: unknown;
}) {
  const { actor } = await requireStaffActor();
  const { error } = await createAdminClient().rpc(
    "application_assign_reviewer",
    {
      p_actor: actor,
      p_application_id: params.applicationId,
      p_reviewer_id:
        typeof params.reviewerId === "string" ? params.reviewerId : "",
    },
  );

  if (error) {
    throw toAssessmentChangeError(error);
  }

  revalidateAssessment(params.applicationId);
}

/**
 * Replaces the engine's figure for one category (decision M-2). The reason and
 * the figure it replaces stay in the history, and any approval is withdrawn.
 */
export async function overrideCategoryScore(params: {
  applicationId: string;
  category: unknown;
  note: unknown;
  score: unknown;
}) {
  const { actor } = await requireStaffActor();
  const { category, score } = parseScoreOverride(params);
  const admin = createAdminClient();

  await changeAssessment(admin, params.applicationId, () => ({
    call: (plan) =>
      admin.rpc("assessment_override_score", {
        p_actor: actor,
        p_application_id: params.applicationId,
        p_category: category,
        p_plan: plan,
        p_reason: typeof params.note === "string" ? params.note : "",
        p_score: score,
      }),
  }));
}

export async function resolveRiskFlag(params: {
  applicationId: string;
  flagId: string;
  resolutionNotes: unknown;
}) {
  const { actor } = await requireStaffActor();
  const admin = createAdminClient();

  await changeAssessment(admin, params.applicationId, (inputs) => ({
    call: (plan) =>
      admin.rpc("assessment_resolve_flag", {
        p_actor: actor,
        p_application_id: params.applicationId,
        p_flag_id: params.flagId,
        p_note:
          typeof params.resolutionNotes === "string"
            ? params.resolutionNotes
            : "",
        p_plan: plan,
      }),
    inputs: withRecord(inputs, { open_flags: inputs.record.open_flags - 1 }),
  }));
}

/** Long enough for the browser to follow the link, and no longer. */
const DOCUMENT_LINK_SECONDS = 60;

/**
 * A link to one of the ministry's documents, for the reviewer who asked for
 * it. The opening is recorded first: if it cannot be, there is no link.
 */
export async function openDocument(params: {
  applicationId: string;
  documentId: string;
}) {
  const { actor, user } = await requireStaffActor();
  const admin = createAdminClient();
  await assertNoDeclaredConflict(admin, params.applicationId, user.id);
  const { data: document } = await admin
    .from("documents")
    .select("id, document_type, file_name, storage_path")
    .eq("id", params.documentId)
    .eq("application_id", params.applicationId)
    .maybeSingle();

  if (!document) {
    throw new AssessmentChangeError("That document could not be found.", 404);
  }

  const { error } = await admin.rpc("staff_record_access", {
    p_action: "document_opened",
    p_actor: actor,
    p_application_id: params.applicationId,
    p_details: {
      document_id: document.id,
      document_type: document.document_type,
      file_name: document.file_name,
    },
  });

  if (error) {
    throw toAssessmentChangeError(error);
  }

  const { data: link } = await admin.storage
    .from("ministry-documents")
    .createSignedUrl(document.storage_path, DOCUMENT_LINK_SECONDS);

  if (!link?.signedUrl) {
    throw new AssessmentChangeError(
      "The file could not be found in SAVE's storage.",
      404,
    );
  }

  return link.signedUrl;
}

export async function markDocumentReviewed(params: {
  applicationId: string;
  documentId: string;
  reviewed: boolean;
}) {
  const { actor } = await requireStaffActor();
  const admin = createAdminClient();

  await changeAssessment(admin, params.applicationId, async (inputs) => {
    const { data: document } = await admin
      .from("documents")
      .select("reviewed")
      .eq("id", params.documentId)
      .eq("application_id", params.applicationId)
      .maybeSingle();
    const changes = document && document.reviewed !== params.reviewed;

    return {
      call: (plan) =>
        admin.rpc("assessment_review_document", {
          p_actor: actor,
          p_application_id: params.applicationId,
          p_document_id: params.documentId,
          p_plan: plan,
          p_reviewed: params.reviewed,
        }),
      inputs: changes
        ? withRecord(inputs, {
            unreviewed_documents:
              inputs.record.unreviewed_documents + (params.reviewed ? -1 : 1),
          })
        : inputs,
    };
  });
}

/** The results staff may record for an external check. */
const CHECK_STATUSES = new Set([
  "pending",
  "pass",
  "flag",
  "fail",
  "not_applicable",
]);

/**
 * Records what a reviewer found for one external check: on the check they were
 * looking at, or as a new one when that source had none. If the record holds
 * something else by now, it is refused, so that they read the newer result
 * before replacing it.
 */
export async function saveExternalCheck(params: {
  applicationId: string;
  checkId?: string;
  /** When the check they were looking at was made. Null when there was none. */
  expectedCheckedAt: string | null;
  note?: string;
  scoreImpact?: number | null;
  source: unknown;
  status: unknown;
  summary: unknown;
}) {
  const { actor } = await requireStaffActor();
  const source = typeof params.source === "string" ? params.source.trim() : "";
  const status = typeof params.status === "string" ? params.status : "";

  if (!source || !CHECK_STATUSES.has(status)) {
    throw new Error("A check needs its source and one of the listed results.");
  }

  const admin = createAdminClient();
  const expected = Date.parse(params.expectedCheckedAt ?? "");

  await changeAssessment(admin, params.applicationId, (inputs) => {
    const existing = inputs.checks.find((check) =>
      params.checkId ? check.id === params.checkId : check.source === source,
    );

    if (
      params.checkId
        ? !existing ||
          !Object.is(Date.parse(existing.checked_at ?? ""), expected)
        : existing
    ) {
      throw new AssessmentChangeError(
        "This check changed since you opened it. The page now shows the latest result: read it, then save yours again if it still stands.",
        409,
      );
    }

    const id = existing?.id ?? crypto.randomUUID();
    const checkedAt = new Date().toISOString();

    return {
      call: (plan) =>
        admin.rpc("assessment_save_check", {
          p_actor: actor,
          p_application_id: params.applicationId,
          p_check: {
            checked_at: checkedAt,
            id,
            note: params.note ?? null,
            score_impact: params.scoreImpact ?? null,
            source,
            status,
            summary: typeof params.summary === "string" ? params.summary : null,
          },
          p_plan: plan,
        }),
      inputs: {
        ...inputs,
        checks: sortChecks([
          ...inputs.checks.filter((check) => check.id !== id),
          {
            checked_at: checkedAt,
            id,
            raw_status: existing?.raw_status ?? null,
            recorded_by_reviewer: true,
            source,
            status,
          },
        ]),
      },
    };
  });
}

export async function createReviewerNote(params: {
  applicationId: string;
  /**
   * A note is internal unless a reviewer deliberately writes it for the
   * ministry. Defaulting to internal keeps an unconsidered note private.
   */
  ministryFacing?: boolean;
  note: unknown;
  section?: unknown;
}) {
  const { actor } = await requireStaffActor();
  const admin = createAdminClient();

  await changeAssessment(admin, params.applicationId, (inputs) => ({
    call: (plan) =>
      admin.rpc("assessment_add_note", {
        p_actor: actor,
        p_application_id: params.applicationId,
        p_ministry_facing: params.ministryFacing === true,
        p_note: typeof params.note === "string" ? params.note : "",
        p_plan: plan,
        p_section: typeof params.section === "string" ? params.section : null,
      }),
    inputs: withRecord(inputs, { notes: inputs.record.notes + 1 }),
  }));
}

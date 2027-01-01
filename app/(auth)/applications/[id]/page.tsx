import Link from "next/link";

import { ViewModeSwitcher } from "@/components/app/view-mode-switcher";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { StaffShell } from "@/components/dashboard/staff-shell";
import {
  AiSummaryButton,
  AssignReviewerForm,
  DocumentReviewToggle,
  ExternalCheckForm,
  NoteForm,
  OverrideScoreForm,
  ResolveFlagForm,
  RunAssessmentButton,
  StatusForm,
} from "@/components/dashboard/workspace-actions";
import {
  RecordEngagementForm,
  RelationalDiligenceExceptionForm,
} from "@/components/dashboard/diligence-actions";
import { RelocatedQuestions } from "@/components/dashboard/relocated-questions";
import {
  BriefApprovalControls,
  DecisionControls,
  EvidenceCollectionControls,
  LibraryVisibilityToggle,
  MaterialChangeControls,
} from "@/components/dashboard/publishing-actions";
import { DeclineControls } from "@/components/dashboard/decline-controls";
import {
  BriefStatusBadge,
  ValidityDates,
} from "@/components/dashboard/brief-status";
import {
  AddRoadmapItemForm,
  RoadmapStatusControl,
  ShareFindingsControl,
} from "@/components/dashboard/roadmap-actions";
import {
  Badge,
  type BadgeTone,
  Btn,
  Callout,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  DataList,
  DataRow,
  Divider,
  EmptyState,
  Meter,
  Monogram,
  PageTitle,
  ScoreDial,
  Table,
  Tabs,
  Td,
  Th,
  formatDate,
} from "@/components/save/primitives";
import { TopBar } from "@/components/save/shell";
import { DeclareConflictForm } from "@/components/dashboard/conflict-actions";
import { HistoryTable } from "@/components/dashboard/history-table";
import { InquiryDecisionActions } from "@/components/dashboard/inquiry-actions";
import { AiTag, EvidenceTag } from "@/components/save/evidence";
import { StageStrip } from "@/components/save/stage-strip";
import { parseReviewerSummary } from "@/lib/ai/reviewerSummary";
import { getAssessmentHistory } from "@/lib/assessment-history";
import { getDeclineState } from "@/lib/decline";
import {
  getAssessmentStage,
  getBriefProgress,
  getVoiceAlignmentProgress,
} from "@/lib/assessment-stages";
import { AI_LABEL, isAiWrittenCheck } from "@/lib/evidence-classes";
import { isEvaluationStalled } from "@/lib/evaluation-run";
import { isInquiryStageStatus } from "@/lib/inquiry-workflow";
import { getRelocatedDiligence } from "@/lib/relocated-diligence";
import { scoreTone } from "@/lib/recommendation-thresholds";
import {
  answersMatchingRetiredDefaults,
  buildInquirySections,
  getInquirySubmittedAt,
} from "@/lib/staff-inquiry";
import {
  buildVettingSections,
  getVettingSubmittedAt,
  vettingAnswersMatchingRetiredDefaults,
} from "@/lib/staff-vetting";
import {
  DILIGENCE_KIND_LABELS,
  DILIGENCE_STATUS_LABELS,
  type DiligenceKind,
  type DiligenceStatus,
  getDiligenceEngagements,
  getRelationalDiligenceStatus,
} from "@/lib/diligence";
import {
  ROADMAP_STATUS_LABELS,
  type RoadmapStatus,
  getRoadmapItems,
  getRoadmapProgress,
} from "@/lib/roadmap";
import {
  getApplicationDetail,
  getExternalCheckLabel,
  getStatusLabel,
} from "@/lib/review";
import type { RiskFlag } from "@/lib/supabase/types";
import { toDecisionNoticeEmail } from "@/lib/decision-shared";
import { getStandingValidity } from "@/lib/validity";
import { getViewerContext } from "@/lib/view-mode";
import { isWebUrl } from "@/lib/web-url";

/**
 * The reviewer workspace — the approved SAVE design over the canonical review
 * backend. Evidence, scoring, flags, external checks and the decision live on
 * one page so a reviewer never has to hold context across tabs.
 *
 * Every material action is one database change: it is saved together with its
 * history entry and with what it does to a standing approval, or not at all.
 */

/** Stored category keys, with the maximum the scoring engine can award each. */
const CATEGORIES = [
  { key: "leadership", label: "Leadership integrity", max: 20 },
  { key: "doctrine", label: "Doctrine", max: 15 },
  { key: "governance", label: "Governance", max: 15 },
  { key: "financial", label: "Financial stewardship", max: 20 },
  { key: "fruit", label: "Fruit", max: 20 },
  { key: "external", label: "External signals", max: 10 },
] as const;

/**
 * Workflow stages a reviewer moves an assessment through. `approved` and
 * `declined` are deliberately absent: they are outcomes of SAVE's formal
 * decision, recorded by its own action, and were previously settable from this
 * dropdown. `hard_stop` is set by the scoring pipeline, not chosen here.
 */
const STATUS_OPTIONS = [
  "inquiry_submitted",
  "inquiry_approved",
  "vetting_submitted",
  "under_review",
  "more_info_requested",
] as const;

function statusTone(status: string): BadgeTone {
  if (status === "approved") return "sage";
  if (status === "declined" || status === "hard_stop") return "risk";
  if (status === "under_review" || status === "inquiry_approved") return "ink";
  if (status === "more_info_requested") return "brass";
  return "neutral";
}

function severityTone(severity: RiskFlag["severity"]): BadgeTone {
  if (severity === "hard_stop" || severity === "high") return "risk";
  if (severity === "medium") return "clay";
  return "neutral";
}

function isAdverseCheck(status: string) {
  return status === "flag" || status === "fail";
}

function checkTone(status: string): BadgeTone {
  if (status === "pass") return "sage";
  if (isAdverseCheck(status)) return "risk";
  return "neutral";
}

/** A category's share of its maximum, coloured on the published bands (M-2). */
function meterTone(pct: number) {
  const tone = scoreTone(pct);
  return tone === "risk" || tone === "neutral" ? ("clay" as const) : tone;
}

function isAiSummaryOutdated(
  aiSummary: string | null,
  generatedAt: string | null,
  updatedAt: string | null | undefined,
) {
  if (!aiSummary) return false;
  if (!generatedAt) return true;
  if (!updatedAt) return false;

  const generatedMs = Date.parse(generatedAt);
  const updatedMs = Date.parse(updatedAt);

  if (Number.isNaN(generatedMs) || Number.isNaN(updatedMs)) return true;

  return updatedMs > generatedMs;
}

export default async function ApplicationWorkspacePage({
  params,
}: {
  params: { id: string };
}) {
  const [data, viewer] = await Promise.all([
    getApplicationDetail(params.id),
    getViewerContext(),
  ]);
  // Read after the access gate above, never alongside it.
  const isAdmin = viewer.realRole === "admin";
  const [engagements, history, decline] = await Promise.all([
    getDiligenceEngagements(params.id),
    getAssessmentHistory(params.id),
    getDeclineState(params.id, { id: viewer.userId!, isAdmin }),
  ]);
  // SAVE can still decide: nothing is decided yet, or the decision was reopened.
  const canDecide =
    !data.application.decision ||
    Boolean(data.application.evidence_reopened_at);
  const relational = getRelationalDiligenceStatus(
    engagements,
    data.application,
  );
  const validity = getStandingValidity(data.application);
  const roadmapItems = await getRoadmapItems(params.id);
  const roadmapProgress = getRoadmapProgress(roadmapItems);

  const scoreByCategory: Record<string, number> = {
    doctrine: data.scoreSummary.doctrine,
    external: data.scoreSummary.external,
    financial: data.scoreSummary.financial,
    fruit: data.scoreSummary.fruit,
    governance: data.scoreSummary.governance,
    leadership: data.scoreSummary.leadership,
  };

  const componentsByCategory = data.scoreComponents.reduce<
    Record<string, typeof data.scoreComponents>
  >((acc, component) => {
    acc[component.category] = [...(acc[component.category] ?? []), component];
    return acc;
  }, {});

  const reviewerSummary = parseReviewerSummary(data.application.ai_summary);
  const summaryOutdated = isAiSummaryOutdated(
    data.application.ai_summary,
    data.application.ai_summary_generated_at,
    data.application.updated_at,
  );

  const vettingSubmittedAt = getVettingSubmittedAt(data.vetting);
  // A submission whose automatic evaluation failed to start, even after the
  // submission's retries, or stopped before scoring. Nothing restarts it on its
  // own, so staff must see it here.
  const evaluationStalled = isEvaluationStalled({
    latestScoreCalculatedAt: data.latestScore?.calculated_at,
    status: data.application.status,
    vettingSubmittedAt,
  });

  // Answers of an inquiry saved before explicit selection was required that
  // equal the old pre-selection: staff confirm them rather than trust them.
  const retiredDefaultAnswers = answersMatchingRetiredDefaults(
    data.organization,
    data.inquiry,
  );
  // The same for a Complete Application saved before explicit selection.
  const retiredVettingDefaultAnswers = vettingAnswersMatchingRetiredDefaults(
    data.vetting,
  );

  const openFlags = data.flags.filter((flag) => !flag.resolved);
  const unansweredQuestions = getRelocatedDiligence(
    data.notes,
    data.documents,
  ).filter(({ answer }) => !answer);
  const recordedChecks = data.externalChecks.filter((check) => check.id);
  const adverseChecks = recordedChecks.filter((check) =>
    isAdverseCheck(check.status),
  );
  const reviewedDocuments = data.documents.filter(
    (document) => document.reviewed,
  );
  // Added since the decision in force: nobody weighed it when deciding.
  const { decision_date: decidedAt } = data.application;
  const isNewSinceDecision = (uploadedAt: string) =>
    decidedAt !== null && Date.parse(uploadedAt) > Date.parse(decidedAt);
  const voice = data.voiceAlignment;
  const confirmation = voice.alignmentSummary?.confirmation ?? null;
  const stage = getAssessmentStage({
    brief: getBriefProgress(data.brief, data.application.decision_date),
    status: data.application.status,
    voiceAlignment: getVoiceAlignmentProgress(confirmation?.status),
  });
  const respondedInvites = voice.invites.filter((invite) => invite.responded);

  return (
    <StaffShell
      active="queue"
      topBar={
        <TopBar
          actions={
            <>
              <ViewModeSwitcher
                canPreview={viewer.canPreview}
                currentViewMode={viewer.currentViewMode}
              />
              <SignOutButton className="save-focus-ring rounded-md border border-hairline px-3 py-1.5 text-caption font-semibold text-ink-500 transition hover:bg-paper-200 hover:text-ink-800" />
            </>
          }
          breadcrumb={[
            { href: "/dashboard", label: "Queue" },
            { label: data.organization.legal_name },
          ]}
          status={
            <Badge tone={statusTone(data.application.status)}>
              {getStatusLabel(data.application.status)}
            </Badge>
          }
        />
      }
    >
      <div className="flex flex-wrap items-start gap-5">
        <Monogram name={data.organization.legal_name} size="xl" />
        <div className="min-w-0 flex-1">
          <PageTitle
            description={[
              data.organization.entity_type ?? "Entity type not recorded",
              data.organization.ein ? `EIN ${data.organization.ein}` : null,
              // The ministry's latest submission or resubmission — never the
              // date the record happened to be created.
              getInquirySubmittedAt(data.inquiry)
                ? `Submitted ${formatDate(getInquirySubmittedAt(data.inquiry))}`
                : "Not yet submitted",
            ]
              .filter(Boolean)
              .join(" · ")}
            eyebrow={`Application ${data.application.id.slice(0, 8)}`}
          >
            {data.organization.legal_name}
          </PageTitle>
          <div className="mt-4">
            <StageStrip stage={stage} />
          </div>
        </div>
      </div>

      <div className="mt-7">
        <Tabs
          items={[
            {
              active: true,
              href: "#inquiry",
              label: "Submitted inquiry",
            },
            { href: "#application", label: "Complete Application" },
            {
              count: data.documents.length,
              href: "#evidence",
              label: "Evidence",
            },
            { href: "#scoring", label: "Scoring" },
            { count: openFlags.length, href: "#flags", label: "Risk flags" },
            {
              count: recordedChecks.length,
              href: "#external",
              label: "External checks",
            },
            {
              count: engagements.length,
              href: "#diligence",
              label: "Time with leadership",
            },
            { href: "#voice", label: "Voice alignment" },
            {
              count: roadmapItems.length,
              href: "#roadmap",
              label: "Roadmap",
            },
            { href: "#decision", label: "Decision" },
            { href: "#history", label: "History" },
          ]}
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_360px]">
        <div className="min-w-0 space-y-6">
          {/* --------------------------------------------- Submitted inquiry */}
          <Card id="inquiry">
            <CardHeader
              action={
                <Badge
                  tone={
                    getInquirySubmittedAt(data.inquiry) ? "sage" : "neutral"
                  }
                >
                  {getInquirySubmittedAt(data.inquiry)
                    ? `Submitted ${formatDate(getInquirySubmittedAt(data.inquiry))}`
                    : "Not yet submitted"}
                </Badge>
              }
              description="What the ministry told SAVE, in its own words and exactly as submitted. Read-only, and the basis for the inquiry decision."
              title="Submitted inquiry"
            >
              <EvidenceTag kind="self_reported" />
            </CardHeader>
            {buildInquirySections(data.organization, data.inquiry).length ===
            0 ? (
              <EmptyState
                description="This ministry has not submitted its inquiry yet. There is nothing to review until it does."
                title="No inquiry submitted yet"
              />
            ) : (
              <CardBody className="space-y-7">
                {retiredDefaultAnswers.length > 0 ? (
                  <Callout
                    title="Confirm these answers with the ministry"
                    tone="clay"
                  >
                    This inquiry was saved while the form pre-selected an answer
                    for these questions, and each answer below equals that
                    pre-selection, so it may be a default the ministry never
                    changed: {retiredDefaultAnswers.join(", ")}. The answers are
                    shown exactly as submitted.
                  </Callout>
                ) : null}
                {buildInquirySections(data.organization, data.inquiry).map(
                  (inquirySection) => (
                    <section key={inquirySection.title}>
                      <p className="save-eyebrow text-ink-400">
                        {inquirySection.title}
                      </p>
                      <div className="mt-3">
                        <DataList>
                          {inquirySection.rows.map((inquiryRow) =>
                            inquiryRow.narrative ? (
                              <div
                                className="py-3 first:pt-0 last:pb-0"
                                key={inquiryRow.label}
                              >
                                <p className="text-sm text-ink-500">
                                  {inquiryRow.label}
                                </p>
                                <p className="mt-1.5 text-sm leading-relaxed text-ink-900">
                                  {inquiryRow.value}
                                </p>
                              </div>
                            ) : (
                              <DataRow
                                key={inquiryRow.label}
                                label={inquiryRow.label}
                                value={inquiryRow.value}
                              />
                            ),
                          )}
                        </DataList>
                      </div>
                    </section>
                  ),
                )}
              </CardBody>
            )}
          </Card>

          {/* ------------------------------------- Complete Application */}
          <Card id="application">
            <CardHeader
              action={
                <Badge
                  tone={
                    getVettingSubmittedAt(data.vetting) ? "sage" : "neutral"
                  }
                >
                  {getVettingSubmittedAt(data.vetting)
                    ? `Submitted ${formatDate(getVettingSubmittedAt(data.vetting))}`
                    : "Not yet submitted"}
                </Badge>
              }
              description="The ministry's answers to the eight steps of the Complete Application, in its own words and exactly as submitted. Read-only ministry evidence — scoring, risk flags and AI-assisted analysis appear separately below."
              title="Complete Application"
            >
              <EvidenceTag kind="self_reported" />
            </CardHeader>
            {buildVettingSections(data.vetting).length === 0 ? (
              <EmptyState
                description="This ministry has not submitted its Complete Application yet. There is nothing to review until it does."
                title="No Complete Application submitted yet"
              />
            ) : (
              <CardBody className="space-y-7">
                {retiredVettingDefaultAnswers.length > 0 ? (
                  <Callout
                    title="Confirm these answers with the ministry"
                    tone="clay"
                  >
                    This Complete Application was saved while the form
                    pre-selected an answer for these questions, and each answer
                    below equals that pre-selection, so it may be a default the
                    ministry never changed:{" "}
                    {retiredVettingDefaultAnswers.join(", ")}. The answers are
                    shown exactly as submitted.
                  </Callout>
                ) : null}
                {buildVettingSections(data.vetting).map((vettingSection) => (
                  <section key={vettingSection.title}>
                    <p className="save-eyebrow text-ink-400">
                      {vettingSection.title}
                    </p>
                    <div className="mt-3">
                      <DataList>
                        {vettingSection.rows.map((vettingRow) =>
                          vettingRow.narrative ? (
                            <div
                              className="py-3 first:pt-0 last:pb-0"
                              key={vettingRow.label}
                            >
                              <p className="text-sm text-ink-500">
                                {vettingRow.label}
                              </p>
                              <p className="mt-1.5 text-sm leading-relaxed text-ink-900">
                                {vettingRow.value}
                              </p>
                            </div>
                          ) : (
                            <DataRow
                              key={vettingRow.label}
                              label={vettingRow.label}
                              value={vettingRow.value}
                            />
                          ),
                        )}
                      </DataList>
                    </div>
                  </section>
                ))}
              </CardBody>
            )}
          </Card>

          {/* ------------------------------------------------------ Evidence */}
          <Card id="evidence">
            <CardHeader
              action={
                <Badge tone={data.documents.length > 0 ? "ink" : "neutral"}>
                  {reviewedDocuments.length} of {data.documents.length} reviewed
                </Badge>
              }
              description="Documents the ministry has supplied. Each opening is recorded in this assessment's history. Read them here and keep no copies."
              title="Evidence"
            >
              <EvidenceTag kind="documented" />
            </CardHeader>
            {data.documents.length === 0 ? (
              <EmptyState
                description="Nothing has been uploaded against this application yet."
                title="No documents"
              />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Document</Th>
                    <Th>Type</Th>
                    <Th>Uploaded</Th>
                    <Th align="right" />
                  </tr>
                </thead>
                <tbody>
                  {data.documents.map((document) => (
                    <tr key={document.id}>
                      <Td>
                        <a
                          className="save-focus-ring rounded-sm font-medium text-ink-900 underline decoration-hairline underline-offset-4 hover:text-ink-600"
                          href={`/api/applications/${params.id}/documents/${document.id}/open`}
                          rel="noreferrer"
                          target="_blank"
                        >
                          {document.file_name}
                        </a>
                        {document.uploadedByEmail ? (
                          <p className="mt-0.5 text-caption text-ink-400">
                            {document.uploadedByEmail}
                          </p>
                        ) : null}
                        {isNewSinceDecision(document.uploaded_at) ? (
                          <p className="mt-1.5">
                            <Badge tone="clay">Added after the decision</Badge>
                          </p>
                        ) : null}
                      </Td>
                      <Td>{document.document_type}</Td>
                      <Td numeric>{formatDate(document.uploaded_at)}</Td>
                      <Td align="right">
                        <DocumentReviewToggle
                          applicationId={params.id}
                          documentId={document.id}
                          reviewed={document.reviewed}
                        />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          {/* ------------------------------------------------------- Scoring */}
          <Card id="scoring">
            <CardHeader
              action={
                <RunAssessmentButton
                  applicationId={params.id}
                  blockedReason={
                    data.hasVettingResponse
                      ? null
                      : "The ministry has not submitted its vetting answers yet, so the scoring engine cannot run."
                  }
                />
              }
              description="Scores inform the assessment; they do not decide it. An override needs a written reason, and every earlier score is kept."
              title="Scoring"
            />
            <CardBody>
              {evaluationStalled ? (
                <Callout
                  className="mb-5"
                  title="Evaluation did not finish"
                  tone="clay"
                >
                  The Complete Application was submitted on{" "}
                  {formatDate(vettingSubmittedAt)}, and no score has been
                  calculated since: the automatic run failed to start or stopped
                  before scoring. Run the assessment pipeline to evaluate it.
                </Callout>
              ) : null}
              {data.latestScore ? (
                <>
                  <div className="flex flex-wrap items-center gap-7">
                    <ScoreDial
                      label="Composite"
                      score={data.scoreSummary.total}
                    />
                    <div className="min-w-0 flex-1">
                      <DataList>
                        <DataRow
                          label="Composite"
                          value={`${data.scoreSummary.total} / ${data.scoreSummary.max}`}
                        />
                        <DataRow
                          label="Score indicates"
                          value={data.scoreRecommendation}
                        />
                        <DataRow
                          label="Calculated"
                          value={formatDate(data.latestScore.calculated_at)}
                        />
                        <DataRow
                          label="Reviewer override"
                          value={data.latestScore.override_by ? "Yes" : "None"}
                        />
                      </DataList>
                    </div>
                  </div>

                  {data.latestScore.is_hard_stop ? (
                    <Callout
                      className="mt-5"
                      title="Hard stop recorded"
                      tone="risk"
                    >
                      {data.latestScore.hard_stop_reason ??
                        "The scoring engine recorded a hard stop for this application."}
                    </Callout>
                  ) : null}

                  {data.latestScore.override_notes ? (
                    <Callout
                      className="mt-5"
                      title="Most recent override"
                      tone="brass"
                    >
                      {data.latestScore.override_notes}
                    </Callout>
                  ) : null}

                  <Divider className="my-6" />

                  <ul className="divide-y divide-hairline">
                    {CATEGORIES.map((category) => {
                      const score = scoreByCategory[category.key] ?? 0;
                      const pct = Math.round((score / category.max) * 100);
                      const components =
                        componentsByCategory[category.key] ?? [];

                      return (
                        <li className="py-4 first:pt-0" key={category.key}>
                          <div className="flex items-baseline justify-between gap-4">
                            <p className="text-sm font-semibold text-ink-900">
                              {category.label}
                            </p>
                            <span className="save-numeric text-sm font-semibold text-ink-900">
                              {score} / {category.max}
                            </span>
                          </div>
                          <div className="mt-2.5">
                            <Meter tone={meterTone(pct)} value={pct} />
                          </div>
                          {components.length > 0 ? (
                            <ul className="mt-3 space-y-2">
                              {components.map((component) => (
                                <li
                                  className="rounded-md bg-surface-sunken px-3.5 py-2.5"
                                  key={component.id}
                                >
                                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                                    <p className="text-caption font-medium text-ink-800">
                                      {component.criterion}
                                    </p>
                                    <span className="save-numeric text-caption font-semibold text-ink-700">
                                      {component.awarded_points} /{" "}
                                      {component.max_points}
                                    </span>
                                  </div>
                                  {component.rationale ? (
                                    <p className="mt-1 text-caption leading-relaxed text-ink-500">
                                      {component.rationale}
                                    </p>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : (
                <EmptyState
                  description="No score has been calculated yet. Run the assessment pipeline to score this application from its answers, documents and external checks."
                  title="Not yet scored"
                />
              )}
            </CardBody>

            {data.latestScore ? (
              <CardBody className="border-t border-hairline">
                <OverrideScoreForm
                  applicationId={params.id}
                  categories={CATEGORIES.map((category) => ({
                    label: `${category.label} (max ${category.max})`,
                    value: category.key,
                  }))}
                />
              </CardBody>
            ) : null}
          </Card>

          {/* --------------------------------------------------- AI summary */}
          <Card id="summary">
            <CardHeader
              action={<AiSummaryButton applicationId={params.id} />}
              description="Written by AI from the ministry's submitted answers, external checks and reviewer notes. It is neither the ministry's testimony nor a SAVE finding — read the submitted inquiry above for what the ministry actually said. Advisory only: it never sets a score."
              title="AI review summary"
            >
              <AiTag />
            </CardHeader>
            <CardBody>
              {summaryOutdated ? (
                <Callout
                  className="mb-5"
                  title="This summary may be out of date"
                  tone="clay"
                >
                  The application has changed since the summary was generated on{" "}
                  {formatDate(data.application.ai_summary_generated_at)}.
                </Callout>
              ) : null}

              {reviewerSummary ? (
                <div className="space-y-5">
                  <div>
                    <p className="save-eyebrow text-ink-400">
                      Executive summary
                    </p>
                    <p className="mt-2 text-sm leading-relaxed text-ink-700">
                      {reviewerSummary.executive_summary}
                    </p>
                  </div>

                  <div className="grid gap-5 md:grid-cols-2">
                    <div>
                      <p className="save-eyebrow text-ink-400">Strengths</p>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink-700">
                        {reviewerSummary.top_strengths.map((strength) => (
                          <li key={strength}>{strength}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="save-eyebrow text-ink-400">Risks</p>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink-700">
                        {reviewerSummary.top_risks.map((risk) => (
                          <li key={risk}>{risk}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {reviewerSummary.follow_up_questions.length > 0 ? (
                    <div>
                      <p className="save-eyebrow text-ink-400">
                        Follow-up questions
                      </p>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink-700">
                        {reviewerSummary.follow_up_questions.map((question) => (
                          <li key={question}>{question}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : data.application.ai_summary ? (
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-700">
                  {data.application.ai_summary}
                </p>
              ) : (
                <EmptyState
                  description="Generate one after reviewing the inquiry, vetting answers, documents and external checks."
                  title="No AI summary yet"
                />
              )}
            </CardBody>
          </Card>

          {/* ----------------------------------------------------- Risk flags */}
          <Card id="flags">
            <CardHeader
              action={
                openFlags.length > 0 ? (
                  <Badge tone="risk">{openFlags.length} open</Badge>
                ) : (
                  <Badge tone="sage">None open</Badge>
                )
              }
              description="Raised by the scoring engine or by a reviewer. Resolving one requires a written resolution."
              title="Risk flags"
            />
            {data.flags.length === 0 ? (
              <EmptyState
                description="No risk flags have been raised against this application."
                title="No flags"
              />
            ) : (
              <div className="divide-y divide-hairline">
                {data.flags.map((flag) => (
                  <div
                    className="flex flex-wrap items-start gap-4 px-6 py-5"
                    key={flag.id}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <Badge tone={severityTone(flag.severity)}>
                          {getStatusLabel(flag.severity)}
                        </Badge>
                        <span className="text-caption text-ink-400">
                          {flag.category} · {flag.flag_code}
                        </span>
                      </div>
                      <p className="mt-2.5 max-w-prose text-sm leading-relaxed text-ink-700">
                        {flag.description}
                      </p>
                      {flag.resolved ? (
                        <p className="mt-2 text-caption text-ink-400">
                          Resolved {formatDate(flag.resolved_at)}
                          {flag.resolution_notes
                            ? ` — ${flag.resolution_notes}`
                            : ""}
                        </p>
                      ) : null}
                    </div>
                    {flag.resolved ? (
                      <Badge tone="sage">Resolved</Badge>
                    ) : (
                      <ResolveFlagForm
                        applicationId={params.id}
                        flagId={flag.id}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* ------------------------------------------------ External checks */}
          <Card id="external">
            <CardHeader
              action={
                adverseChecks.length > 0 ? (
                  <Badge tone="risk">{adverseChecks.length} adverse</Badge>
                ) : (
                  <Badge tone="sage">0 adverse</Badge>
                )
              }
              description="Run by the assessment pipeline and re-checked by a reviewer before any decision."
              title="External checks"
            />
            <div className="divide-y divide-hairline">
              {data.externalChecks.map((check, index) => (
                <div
                  className="px-6 py-4"
                  // A new run replaces its own rows, and what a reviewer was
                  // typing about one stays in the form: by what was checked,
                  // not by id. A reviewer's own row is never replaced.
                  key={
                    check.checked_by || check.checked_actor_id || !check.id
                      ? check.id || `${check.source}-${index}`
                      : `${check.source}-${
                          (check.raw_result as { document_id?: string } | null)
                            ?.document_id ?? "ministry"
                        }`
                  }
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <p className="text-sm font-semibold text-ink-900">
                          {getExternalCheckLabel(check.source)}
                        </p>
                        <Badge tone={checkTone(check.status)}>
                          {getStatusLabel(check.status)}
                        </Badge>
                        {isAiWrittenCheck(check) ? (
                          <Badge tone="brass">{AI_LABEL}</Badge>
                        ) : null}
                      </div>
                      <p className="mt-1 text-caption leading-relaxed text-ink-500">
                        {check.summary ?? "No result recorded."}
                      </p>
                      {check.checked_at ? (
                        <p className="save-numeric mt-1 text-micro text-ink-400">
                          Checked {formatDate(check.checked_at)}
                        </p>
                      ) : null}
                    </div>
                    <ExternalCheckForm
                      applicationId={params.id}
                      check={{
                        checked_at: check.checked_at,
                        id: check.id,
                        score_impact: check.score_impact,
                        source: check.source,
                        status: check.status,
                        summary: check.summary,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* ------------------------------------------ Time with leadership */}
          <Card id="diligence">
            <CardHeader
              action={<RecordEngagementForm applicationId={params.id} />}
              description="SAVE's judgment is not only documentary. This is the record of time actually spent with this leadership — internal to SAVE unless a reviewer writes a donor excerpt."
              title="Time with leadership"
            >
              <EvidenceTag kind="reviewer_finding" />
            </CardHeader>
            <CardBody>
              {relational.satisfiedByEngagement ? (
                <Callout title="In-person time recorded" tone="sage">
                  {relational.inPersonCompleted.length} in-person{" "}
                  {relational.inPersonCompleted.length === 1
                    ? "engagement has"
                    : "engagements have"}{" "}
                  taken place with this leadership.
                </Callout>
              ) : relational.exception ? (
                <Callout
                  title="Documented exception to in-person diligence"
                  tone="brass"
                >
                  {relational.exception}
                </Callout>
              ) : (
                <Callout title="No in-person time recorded yet" tone="clay">
                  Strongly Recommended requires an onsite visit or a shared meal
                  with this leadership, or an exception documented by a SAVE
                  administrator.
                </Callout>
              )}
            </CardBody>

            {engagements.length > 0 ? (
              <div className="divide-y divide-hairline border-t border-hairline">
                {engagements.map((engagement) => (
                  <div className="px-6 py-5" key={engagement.id}>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Badge tone="ink">
                        {
                          DILIGENCE_KIND_LABELS[
                            engagement.kind as DiligenceKind
                          ]
                        }
                      </Badge>
                      <Badge
                        tone={
                          engagement.status === "scheduled" ? "neutral" : "sage"
                        }
                      >
                        {
                          DILIGENCE_STATUS_LABELS[
                            engagement.status as DiligenceStatus
                          ]
                        }
                      </Badge>
                      {engagement.visibility === "summary_shareable" ? (
                        <Badge tone="brass">Excerpt shareable</Badge>
                      ) : (
                        <Badge tone="neutral">Internal only</Badge>
                      )}
                      <span className="save-numeric text-caption text-ink-400">
                        {formatDate(engagement.occurred_on)}
                        {engagement.location ? ` · ${engagement.location}` : ""}
                      </span>
                    </div>

                    {engagement.narrative ? (
                      <p className="mt-3 max-w-prose whitespace-pre-wrap text-sm leading-relaxed text-ink-700">
                        {engagement.narrative}
                      </p>
                    ) : null}

                    {engagement.save_participants.length > 0 ? (
                      <p className="mt-2 text-caption text-ink-400">
                        SAVE: {engagement.save_participants.join(", ")}
                      </p>
                    ) : null}

                    {engagement.strengths.length > 0 ||
                    engagement.concerns.length > 0 ? (
                      <div className="mt-3 grid gap-4 sm:grid-cols-2">
                        {engagement.strengths.length > 0 ? (
                          <div>
                            <p className="save-eyebrow mb-1.5 text-ink-400">
                              Strengths
                            </p>
                            <ul className="list-disc space-y-1 pl-5 text-caption leading-relaxed text-ink-600">
                              {engagement.strengths.map((item: string) => (
                                <li key={item}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {engagement.concerns.length > 0 ? (
                          <div>
                            <p className="save-eyebrow mb-1.5 text-ink-400">
                              Concerns
                            </p>
                            <ul className="list-disc space-y-1 pl-5 text-caption leading-relaxed text-ink-600">
                              {engagement.concerns.map((item: string) => (
                                <li key={item}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {Array.isArray(engagement.follow_ups) &&
                    engagement.follow_ups.length > 0 ? (
                      <div className="mt-3">
                        <p className="save-eyebrow mb-1.5 text-ink-400">
                          Follow-up
                        </p>
                        <ul className="list-disc space-y-1 pl-5 text-caption leading-relaxed text-ink-600">
                          {engagement.follow_ups.map((item: unknown) => (
                            <li key={String(item)}>{String(item)}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                description="No visits, meals or leadership conversations have been recorded against this assessment."
                title="Nothing recorded"
              />
            )}

            {!isInquiryStageStatus(data.application.status) ? (
              <RelocatedQuestions
                applicationId={params.id}
                documents={data.documents}
                notes={data.notes}
              />
            ) : null}

            {isAdmin ? (
              <CardBody className="border-t border-hairline">
                <RelationalDiligenceExceptionForm
                  applicationId={params.id}
                  current={relational.exception}
                />
              </CardBody>
            ) : null}
          </Card>

          {/* ------------------------------------------------ Voice alignment */}
          <Card id="voice">
            <CardHeader
              action={
                <Btn
                  href={`/applications/${params.id}/voice-alignment`}
                  size="sm"
                  variant="secondary"
                >
                  Manage references
                </Btn>
              }
              description="What the people around this ministry say, gathered independently from staff and outside references."
              title="Voice alignment"
            >
              <EvidenceTag kind="voice_alignment" />
            </CardHeader>
            <CardBody>
              <DataList>
                <DataRow
                  label="Collection status"
                  value={<Badge tone="neutral">{voice.status}</Badge>}
                />
                <DataRow
                  label="Internal responses"
                  value={voice.internalCount}
                />
                <DataRow
                  label="External responses"
                  value={voice.externalCount}
                />
                <DataRow
                  label="Invitations sent"
                  value={`${respondedInvites.length} of ${voice.invites.length} returned`}
                />
                <DataRow
                  label="AI synthesis"
                  value={
                    voice.alignmentSummary
                      ? `Generated ${formatDate(voice.alignmentSummary.generatedAt)}`
                      : "Not generated"
                  }
                />
                <DataRow
                  label="Status confirmed by a reviewer"
                  value={
                    confirmation
                      ? `${getStatusLabel(confirmation.status)} · ${confirmation.by}${
                          confirmation.isCurrent
                            ? ""
                            : " (for an earlier synthesis)"
                        }`
                      : "Not confirmed yet"
                  }
                />
              </DataList>
            </CardBody>
          </Card>

          {/* -------------------------------------------------------- Roadmap */}
          <Card id="roadmap">
            <CardHeader
              action={<AddRoadmapItemForm applicationId={params.id} />}
              description="What we are asking this ministry to close, with an owner and a date. This is the shortest path from where they are to the assessment they want — not a punishment list."
              title="Roadmap"
            />

            {roadmapItems.length > 0 ? (
              <CardBody>
                <Meter
                  label="Verified by SAVE"
                  tone="sage"
                  value={roadmapProgress.verifiedPct}
                  valueLabel={`${roadmapProgress.verified} of ${roadmapProgress.total} verified · ${roadmapProgress.open} open`}
                />
              </CardBody>
            ) : null}

            {roadmapItems.length > 0 ? (
              <div className="divide-y divide-hairline border-t border-hairline">
                {roadmapItems.map((item) => (
                  <div
                    className="flex flex-wrap items-start gap-4 px-6 py-4"
                    key={item.id}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink-900">
                        {item.title}
                      </p>
                      {item.detail ? (
                        <p className="mt-1 max-w-prose text-caption leading-relaxed text-ink-500">
                          {item.detail}
                        </p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-400">
                        {item.category ? (
                          <span className="capitalize">{item.category}</span>
                        ) : null}
                        {item.owner ? <span>Owner · {item.owner}</span> : null}
                        {item.due_date ? (
                          <span className="save-numeric">
                            Due {formatDate(item.due_date)}
                          </span>
                        ) : null}
                        <Badge
                          tone={
                            item.status === "verified"
                              ? "sage"
                              : item.status === "waived"
                                ? "neutral"
                                : item.status === "in_progress"
                                  ? "ink"
                                  : "clay"
                          }
                        >
                          {ROADMAP_STATUS_LABELS[item.status as RoadmapStatus]}
                        </Badge>
                      </div>
                    </div>
                    <RoadmapStatusControl
                      applicationId={params.id}
                      current={item.status}
                      itemId={item.id}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                description="Nothing has been asked of this ministry yet. Roadmap items usually come from the gaps a reviewer records against a category."
                title="No roadmap items"
              />
            )}

            <CardBody className="border-t border-hairline">
              {data.application.findings_shared_at ? (
                <Callout title="Findings are with the ministry" tone="sage">
                  Shared {formatDate(data.application.findings_shared_at)}. The
                  ministry can now read the findings written for it, and this
                  roadmap, in its own portal. Internal notes and relational
                  diligence stay inside SAVE.
                </Callout>
              ) : (
                <Callout title="Findings are internal" tone="ink">
                  The ministry cannot see its findings or this roadmap yet.
                  Nothing reaches them until a reviewer shares it — and only
                  notes written as findings for the ministry are ever included.
                </Callout>
              )}
              <div className="mt-3.5">
                <ShareFindingsControl
                  applicationId={params.id}
                  sharedAt={data.application.findings_shared_at}
                />
              </div>
            </CardBody>
          </Card>

          {/* ------------------------------------------------------- Decision */}
          <Card id="decision">
            <CardHeader
              description="Moving an application changes what the ministry sees. Publishing to donors is gated separately."
              title="Decision"
            />
            <CardBody className="space-y-5">
              {openFlags.length > 0 ? (
                <Callout
                  title={`${openFlags.length} unresolved risk ${
                    openFlags.length === 1 ? "flag" : "flags"
                  }`}
                  tone="clay"
                >
                  Resolve or record a resolution for each open flag before
                  approving this application.
                </Callout>
              ) : null}

              {!isInquiryStageStatus(data.application.status) &&
              unansweredQuestions.length > 0 ? (
                <Callout
                  title={`${unansweredQuestions.length} diligence ${
                    unansweredQuestions.length === 1 ? "question" : "questions"
                  } not yet recorded`}
                  tone="brass"
                >
                  {unansweredQuestions
                    .map(({ question }) => question.title)
                    .join(", ")}
                  . Record what you learned under{" "}
                  <a className="underline underline-offset-4" href="#diligence">
                    Time with leadership
                  </a>{" "}
                  before deciding.
                </Callout>
              ) : null}

              {/* While a decline is proposed, it is answered first. */}
              {!isInquiryStageStatus(data.application.status) &&
              isAdmin &&
              !decline.open ? (
                <DecisionControls
                  applicationId={params.id}
                  briefApprovedAt={data.brief?.approved_at ?? null}
                  decision={data.application.decision}
                  decisionActorEmail={data.application.decision_actor_email}
                  decisionDate={data.application.decision_date}
                  decisionNotes={data.application.decision_notes}
                  declineProposedBy={decline.lastProposedBy}
                  evidenceReopened={Boolean(
                    data.application.evidence_reopened_at,
                  )}
                />
              ) : data.application.decision ? (
                <Callout title="Recorded decision" tone="ink">
                  {getStatusLabel(data.application.decision)} on{" "}
                  {formatDate(data.application.decision_date)}
                  {data.application.decision_notes
                    ? ` — ${data.application.decision_notes}`
                    : ""}
                </Callout>
              ) : null}

              {decline.open ||
              (canDecide &&
                !isInquiryStageStatus(data.application.status) &&
                data.vetting?.submitted_at) ? (
                <DeclineControls
                  applicationId={params.id}
                  key={decline.open?.id}
                  proposal={decline.open}
                />
              ) : null}

              {data.portalEmails.length > 0 ? (
                <Callout title="Tell the ministry" tone="ink">
                  Its portal shows it privately what SAVE decided and the
                  message written for it. SAVE sends no email about it, so{" "}
                  <a
                    className="underline underline-offset-4"
                    href={toDecisionNoticeEmail(data.portalEmails)}
                  >
                    write to the ministry
                  </a>{" "}
                  and ask them to sign in. The reasons stay in the portal.
                </Callout>
              ) : null}

              {data.application.decision ? (
                <EvidenceCollectionControls
                  applicationId={params.id}
                  reopenedAt={data.application.evidence_reopened_at}
                />
              ) : null}

              {data.application.decision && data.brief?.approved_by ? (
                <MaterialChangeControls
                  applicationId={params.id}
                  published={data.brief.published}
                />
              ) : null}

              {isInquiryStageStatus(data.application.status) ? (
                // At the inquiry stage SAVE approves, asks for more, or
                // declines — not a pick from every status in the lifecycle.
                <InquiryDecisionActions applicationId={params.id} />
              ) : (
                <StatusForm
                  applicationId={params.id}
                  current={data.application.status}
                  options={STATUS_OPTIONS.map((status) => ({
                    label: getStatusLabel(status),
                    value: status,
                  }))}
                />
              )}
            </CardBody>
            <CardFooter>
              <span className="text-caption text-ink-400">
                Last updated {formatDate(data.application.updated_at)}
              </span>
              <Btn
                href={`/applications/${params.id}/brief`}
                size="sm"
                variant="secondary"
              >
                {data.brief ? "Open donor brief" : "Create donor brief"}
              </Btn>
            </CardFooter>
          </Card>

          {/* -------------------------------------------------------- History */}
          <Card id="history">
            <CardHeader
              description="Who did what, when and why. Each entry was saved with the change it describes and cannot be edited or removed."
              title="Assessment history"
            />
            <HistoryTable
              empty="Submissions, decisions, score changes, documents opened and Brief approvals appear here."
              entries={history}
            />
          </Card>
        </div>

        {/* ------------------------------------------------------------ Rail */}
        <aside className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Assignment" />
            <CardBody>
              <div className="flex items-center gap-3.5">
                <Monogram
                  name={data.assignedReviewer ?? "Unassigned"}
                  size="md"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink-900">
                    {data.assignedReviewer ?? "Unassigned"}
                  </p>
                  <p className="text-caption text-ink-400">
                    {data.assignedReviewer
                      ? "Assigned reviewer"
                      : "No reviewer carrying this yet"}
                  </p>
                </div>
              </div>
              <Divider className="my-4" />
              <AssignReviewerForm
                applicationId={params.id}
                current={data.assignedReviewer}
                reviewers={data.reviewerOptions}
              />
              <Divider className="my-4" />
              <DeclareConflictForm applicationId={params.id} />
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              action={
                data.notes.length > 0 ? (
                  <Badge tone="neutral">{data.notes.length}</Badge>
                ) : null
              }
              title="Reviewer notes"
            />
            <CardBody>
              <NoteForm applicationId={params.id} />
            </CardBody>
            {data.notes.length > 0 ? (
              <div className="divide-y divide-hairline border-t border-hairline">
                {data.notes.map((note) => (
                  <div className="px-6 py-3.5" key={note.id}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-caption font-semibold text-ink-900">
                        {note.reviewerEmail ?? "Unknown reviewer"}
                      </p>
                      <span className="save-numeric text-micro text-ink-400">
                        {formatDate(note.created_at)}
                      </span>
                    </div>
                    {note.section ? (
                      <p className="mt-0.5 text-micro uppercase tracking-[0.08em] text-ink-400">
                        {note.section}
                      </p>
                    ) : null}
                    <p className="mt-1.5 text-caption leading-relaxed text-ink-600">
                      {note.note}
                    </p>
                  </div>
                ))}
              </div>
            ) : null}
          </Card>

          <Card>
            <CardHeader title="Donor brief" />
            <CardBody>
              {data.brief ? (
                <div className="space-y-2.5">
                  <p className="text-sm font-semibold text-ink-900">
                    {data.brief.headline ?? "Untitled brief"}
                  </p>
                  <p className="text-caption leading-relaxed text-ink-500">
                    {data.brief.ministry_description ??
                      "No description written yet."}
                  </p>
                  <BriefStatusBadge
                    published={data.brief.published}
                    validity={validity}
                  />
                  {validity ? <ValidityDates validity={validity} /> : null}

                  <div className="pt-1">
                    <BriefApprovalControls
                      applicationId={params.id}
                      approvedAt={data.brief.approved_at}
                      approvedByEmail={data.briefApproverEmail}
                      isAuthor={data.isBriefAuthor}
                      reviewNote={data.brief.review_note}
                      reviewOutcome={data.brief.review_outcome}
                      reviewedByEmail={data.brief.reviewed_actor_email}
                    />
                  </div>
                </div>
              ) : (
                <p className="text-caption leading-relaxed text-ink-500">
                  No donor brief has been generated for this application yet.
                </p>
              )}
              <Btn
                className="mt-3.5 w-full"
                href={`/applications/${params.id}/brief`}
                size="sm"
                variant="secondary"
              >
                {data.brief ? "Open brief editor" : "Create brief"}
              </Btn>
            </CardBody>
          </Card>

          <Card className="p-6" tone="sunken">
            <p className="text-sm font-semibold text-ink-900">Organization</p>
            <div className="mt-3">
              <DataList>
                <DataRow
                  label="Entity type"
                  value={data.organization.entity_type ?? "—"}
                />
                <DataRow label="EIN" value={data.organization.ein ?? "—"} />
                <DataRow
                  label="Founded"
                  value={data.organization.year_founded ?? "—"}
                />
                <DataRow
                  label="Website"
                  value={
                    isWebUrl(data.organization.website_url) ? (
                      <Link
                        className="underline decoration-hairline underline-offset-4"
                        href={data.organization.website_url}
                        rel="noreferrer"
                        target="_blank"
                      >
                        Visit
                      </Link>
                    ) : (
                      "—"
                    )
                  }
                />
              </DataList>
            </div>
            {isAdmin ? (
              <LibraryVisibilityToggle
                organizationId={data.organization.id}
                visible={data.organization.library_visible}
              />
            ) : null}
          </Card>
        </aside>
      </div>
    </StaffShell>
  );
}

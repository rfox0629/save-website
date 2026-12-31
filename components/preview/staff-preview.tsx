import { StageStrip } from "@/components/save/stage-strip";
import { getAssessmentStage } from "@/lib/assessment-stages";
import Link from "next/link";

import { BriefEditor } from "@/components/brief/brief-editor";
import { SaveBrief } from "@/components/brief/save-brief";
import { DemoTag } from "@/components/preview/preview-banner";
import {
  GatheredFacts,
  ProgressList,
  realStatusLabel,
} from "@/components/preview/preview-parts";
import { NoDemonstration } from "@/components/preview/ministry-preview";
import { SimulatedApproval } from "@/components/preview/simulated-approval";
import { AppShell, TopBar, type NavGroup } from "@/components/save/shell";
import {
  Badge,
  Callout,
  Card,
  CardBody,
  CardHeader,
  Meter,
  PageTitle,
  ScoreDial,
  Stat,
  StatRow,
  Table,
  Td,
  Th,
} from "@/components/save/primitives";
import { toBriefWording } from "@/lib/brief-shared";
import {
  formatAsOf,
  type Demonstration,
  type PreviewStage,
} from "@/lib/preview-demonstration";
import {
  demonstrationBrief,
  demonstrationBriefContext,
  demonstrationBriefDocument,
  demonstrationValidity,
  type PreviewSubject,
} from "@/lib/preview-view-model";

export type StaffPreviewView =
  | "approval"
  | "brief"
  | "dashboard"
  | "findings"
  | "queue"
  | "review"
  | "scoring";

const STAFF_VIEWS: { key: StaffPreviewView; label: string }[] = [
  { key: "dashboard", label: "Dashboard" },
  { key: "queue", label: "Application queue" },
  { key: "review", label: "Application review" },
  { key: "scoring", label: "Evaluation and scoring" },
  { key: "findings", label: "Reviewer notes" },
  { key: "brief", label: "SAVE Brief editor" },
  { key: "approval", label: "Approval and decision" },
];

export function staffPreviewView(view: string | undefined): StaffPreviewView {
  return STAFF_VIEWS.find((item) => item.key === view)?.key ?? "dashboard";
}

const CATEGORIES = [
  { key: "leadership_score", label: "Leadership", max: 20 },
  { key: "doctrine_score", label: "Doctrine", max: 15 },
  { key: "governance_score", label: "Governance", max: 15 },
  { key: "financial_score", label: "Financial stewardship", max: 20 },
  { key: "fruit_score", label: "Fruit", max: 20 },
  { key: "external_trust_score", label: "External trust", max: 10 },
] as const;

function Dot() {
  return (
    <svg aria-hidden="true" fill="none" viewBox="0 0 16 16">
      <circle cx="8" cy="8" fill="currentColor" r="4" />
    </svg>
  );
}

/**
 * The staff workspace for one ministry. A Platform Preview link shows it
 * read-only. The public preview ("simulate") also lets a visitor try the Brief
 * editor and the approval steps, simulated in the browser: neither sends
 * anything to the server.
 */
export function StaffPreview({
  base,
  demo,
  donorBriefHref,
  preview,
  review = false,
  simulate = false,
  stage = "demo",
  view,
}: {
  base: string;
  demo: Demonstration | null;
  /** Where the simulated publication leads: the preview's donor Brief. */
  donorBriefHref?: string;
  preview: PreviewSubject;
  /** The private review view: shown as in real use, without demonstration wording. */
  review?: boolean;
  simulate?: boolean;
  /** "current": the ministry's real position, so nothing is labelled simulated. */
  stage?: PreviewStage;
  view: StaffPreviewView;
}) {
  const current = stage === "current";
  const asOf = demo?.current_stage
    ? formatAsOf(demo.current_stage.as_of)
    : null;
  const href = (key: StaffPreviewView) =>
    key === "dashboard" ? base : `${base}?view=${key}`;
  const org = preview.organization;
  const groups: NavGroup[] = [
    {
      items: STAFF_VIEWS.map((item) => ({
        active: item.key === view,
        href: href(item.key),
        icon: <Dot />,
        label: item.label,
      })),
      label: "SAVE staff",
    },
  ];
  const brief = demo ? demonstrationBrief(preview, demo) : null;
  const briefDocument = demo ? demonstrationBriefDocument(preview, demo) : null;
  const title = STAFF_VIEWS.find((item) => item.key === view)?.label ?? "";
  const realStatus = realStatusLabel(preview, demo);
  const verified =
    demo?.facts.filter((fact) => fact.state === "verified").length ?? 0;
  const pending =
    demo?.facts.filter((fact) => fact.state === "pending").length ?? 0;

  return (
    <div className="save-root">
      <AppShell
        account={
          review
            ? { name: "SAVE Reviewer", role: "Staff" }
            : current
              ? { name: "Current stage", role: "Read-only preview" }
              : {
                  name: simulate ? "Demonstration" : "Platform Preview",
                  role: simulate
                    ? "Demonstration staff view"
                    : "Read-only, no staff rights",
                }
        }
        groups={groups}
        homeHref={base}
        persona="staff"
        railTop="var(--preview-bar-h, 0px)"
        topBar={
          <TopBar
            breadcrumb={[{ label: "SAVE staff" }, { label: title }]}
            stickyTop="var(--preview-bar-h, 0px)"
            status={
              review ? undefined : (
                <Badge tone="risk">
                  {simulate
                    ? "Demonstration: nothing is saved"
                    : "Preview: read-only"}
                </Badge>
              )
            }
          />
        }
      >
        <PageTitle
          description={
            review
              ? "Applications, evidence, scoring, Briefs and decisions."
              : simulate
                ? "The SAVE staff workspace, as staff use it. Every action here is simulated in your browser and changes nothing."
                : "One ministry, as SAVE staff see it. Nothing here can be approved, edited, published or deleted."
          }
          eyebrow="Staff Portal"
        >
          {title}
        </PageTitle>

        <div className="mt-8 space-y-6">
          {!demo ? (
            <Card>
              <CardBody>
                <NoDemonstration />
              </CardBody>
            </Card>
          ) : null}

          {demo && view === "dashboard" ? (
            <>
              {current ? (
                <StatRow>
                  <Stat label="Status" value={realStatus} />
                  <Stat label="Facts verified" value={verified} />
                  <Stat
                    label="Items still to come"
                    value={demo.pending.length}
                  />
                  <Stat
                    label="Documents uploaded to SAVE"
                    value={
                      demo.documents.filter((doc) => doc.status === "uploaded")
                        .length
                    }
                  />
                </StatRow>
              ) : (
                <StatRow>
                  <Stat
                    label="Applications in the queue"
                    value={demo.queue.length + 1}
                  />
                  <Stat label="Facts verified" value={verified} />
                  <Stat label="Pending the ministry" value={pending} />
                  <Stat
                    label={review ? "Risk flags" : "Risk flags (demonstration)"}
                    value={demo.risk_flags.length}
                  />
                </StatRow>
              )}
              <Card>
                <CardHeader
                  description="Where this ministry's assessment stands, step by step."
                  title={org.legal_name}
                />
                <CardBody className="space-y-4">
                  <p className="text-sm text-ink-700">
                    {review || current ? "Status" : "Real status"}:{" "}
                    <Badge tone="ink">{realStatus}</Badge>
                    {asOf && current ? (
                      <span className="ml-2 text-ink-400">Verified {asOf}</span>
                    ) : null}
                  </p>
                  <StageStrip
                    stage={getAssessmentStage(
                      demo.brief
                        ? {
                            brief: "published",
                            status: "approved",
                            voiceAlignment: "complete",
                          }
                        : { status: preview.application?.status },
                    )}
                  />
                  <ProgressList progress={demo.progress} />
                  <Link
                    className="inline-block text-sm font-semibold text-ink-900 underline underline-offset-4"
                    href={href("review")}
                  >
                    Open the application
                  </Link>
                </CardBody>
              </Card>
            </>
          ) : null}

          {demo && view === "queue" ? (
            <Card>
              <CardHeader
                description={
                  review || current
                    ? "Every application and where it is."
                    : "Every application and where it is. Rows marked Fictional example are invented to fill the screen."
                }
                title="Application queue"
              />
              <Table>
                <thead>
                  <tr>
                    <Th>Ministry</Th>
                    <Th>Stage</Th>
                    <Th>Updated</Th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <Td>
                      <Link
                        className="font-medium text-ink-900 underline underline-offset-4"
                        href={href("review")}
                      >
                        {org.legal_name}
                      </Link>
                    </Td>
                    <Td>
                      {realStatus}
                      {simulate ? <DemoTag>Lifecycle simulated</DemoTag> : null}
                    </Td>
                    <Td>{current && asOf ? asOf : "—"}</Td>
                  </tr>
                  {demo.queue.map((row) => (
                    <tr key={row.name}>
                      <Td>
                        {row.name}{" "}
                        {row.fictional ? (
                          <Badge tone="neutral">Fictional example</Badge>
                        ) : null}
                      </Td>
                      <Td>{row.stage}</Td>
                      <Td>{row.updated || "—"}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          ) : null}

          {demo && view === "review" ? (
            <>
              <StatRow>
                <Stat
                  label={review || current ? "Status" : "Real status"}
                  value={realStatus}
                />
                <Stat label="Facts verified" value={verified} />
                <Stat
                  label={
                    current ? "Items still to come" : "Pending the ministry"
                  }
                  value={current ? demo.pending.length : pending}
                />
                <Stat
                  label={
                    review || current
                      ? "Risk flags"
                      : "Risk flags (demonstration)"
                  }
                  value={demo.risk_flags.length}
                />
              </StatRow>
              <Card>
                <CardHeader
                  description="Every fact shows where it came from and whether it is verified, recorded activity, or still pending."
                  title="Gathered information"
                />
                <CardBody>
                  <GatheredFacts facts={demo.facts} />
                </CardBody>
              </Card>
              <Card>
                <CardHeader
                  title={<>Risk flags{current ? null : <DemoTag />}</>}
                />
                <CardBody>
                  {current && demo.risk_flags.length === 0 ? (
                    <p className="text-sm text-ink-600">
                      None raised. Risk flags come from scoring the Complete
                      Application, which has not been submitted.
                    </p>
                  ) : null}
                  <ul className="space-y-3">
                    {demo.risk_flags.map((flag) => (
                      <li key={flag.title}>
                        <Badge
                          tone={
                            flag.severity === "low"
                              ? "neutral"
                              : flag.severity === "medium"
                                ? "clay"
                                : "risk"
                          }
                        >
                          {flag.severity}
                        </Badge>{" "}
                        <span className="font-semibold text-ink-900">
                          {flag.title}
                        </span>
                        <p className="mt-1 text-sm text-ink-600">
                          {flag.detail}
                        </p>
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            </>
          ) : null}

          {demo && view === "scoring" ? (
            demo.score ? (
              <Card>
                <CardHeader
                  description={
                    review
                      ? "The SAVE score across its six categories."
                      : "Illustrative figures to show the evaluation screen. They are not computed from this ministry's answers and are not a SAVE score."
                  }
                  title={
                    <>
                      SAVE score
                      <DemoTag />
                    </>
                  }
                />
                <CardBody>
                  <div className="grid items-center gap-8 md:grid-cols-[160px_1fr]">
                    <ScoreDial label="of 100" score={demo.score.total_score} />
                    <div className="space-y-4">
                      {CATEGORIES.map((category) => {
                        const value = demo.score![category.key];
                        return (
                          <Meter
                            key={category.key}
                            label={category.label}
                            value={(value / category.max) * 100}
                            valueLabel={`${value} / ${category.max}`}
                          />
                        );
                      })}
                    </div>
                  </div>
                </CardBody>
              </Card>
            ) : current ? (
              <Card>
                <CardHeader title="SAVE score" />
                <CardBody>
                  <p className="text-sm text-ink-600">
                    Not scored. SAVE scores the Complete Application once it is
                    submitted; it opens after the inquiry is submitted and
                    approved.
                  </p>
                </CardBody>
              </Card>
            ) : (
              <Card>
                <CardBody>
                  <NoDemonstration />
                </CardBody>
              </Card>
            )
          ) : null}

          {demo && view === "findings" && current ? (
            <Card>
              <CardHeader title="Reviewer notes" />
              <CardBody>
                <p className="text-sm text-ink-600">
                  None yet. Reviewers write notes during the assessment, which
                  has not started.
                </p>
              </CardBody>
            </Card>
          ) : null}

          {demo && view === "findings" && !current ? (
            <>
              <Card>
                <CardHeader
                  description="Notes drawn from the gathered evidence, each with its source."
                  title={
                    <>
                      Reviewer notes
                      <DemoTag />
                    </>
                  }
                />
                <CardBody>
                  <ul className="space-y-4">
                    {demo.reviewer_notes.map((note) => (
                      <li key={`${note.section}-${note.body}`}>
                        <Badge tone="ink">{note.section}</Badge>
                        <p className="mt-1.5 text-sm leading-6 text-ink-800">
                          {note.body}
                        </p>
                        {note.source ? (
                          <p className="mt-0.5 text-xs text-ink-400">
                            Source: {note.source}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
              <Card>
                <CardHeader
                  title={
                    <>
                      Findings for the ministry
                      <DemoTag />
                    </>
                  }
                />
                <CardBody>
                  <ul className="space-y-3">
                    {demo.findings.map((finding) => (
                      <li key={finding.title}>
                        <p className="font-semibold text-ink-900">
                          {finding.title}
                        </p>
                        <p className="text-sm text-ink-600">{finding.body}</p>
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            </>
          ) : null}

          {demo && view === "brief" ? (
            brief ? (
              simulate && donorBriefHref ? (
                <>
                  {review ? null : (
                    <Callout
                      title="The real Brief editor, in demonstration mode"
                      tone="risk"
                    >
                      Edit anything to see the donor preview change. Saving and
                      publishing are simulated: nothing is sent to SAVE. The
                      approval shown is simulated too.
                    </Callout>
                  )}
                  <BriefEditor
                    applicationId={brief.application_id}
                    approvedAt={new Date().toISOString()}
                    approvedBy={
                      review
                        ? "the second reviewer"
                        : "a second reviewer (simulated)"
                    }
                    demonstration={{
                      publishedHref: donorBriefHref,
                      quiet: review,
                    }}
                    initialWording={toBriefWording(brief)}
                    context={demonstrationBriefContext(preview)}
                    initialGeneratedAt={brief.generated_at}
                    initialPublicUrl={null}
                    isAuthor={false}
                  />
                </>
              ) : (
                <>
                  <Callout
                    title="Demonstration draft, never approved or published"
                    tone="risk"
                  >
                    This draft shows the Brief editor&apos;s preview. A real
                    Brief needs an author and a different second reviewer, a
                    recorded decision, and publication authorized by the
                    founder.
                  </Callout>
                  {briefDocument ? (
                    <SaveBrief
                      document={briefDocument}
                      draft
                      validity={demonstrationValidity()}
                    />
                  ) : null}
                </>
              )
            ) : current ? (
              <Card>
                <CardHeader title="SAVE Brief" />
                <CardBody>
                  <p className="text-sm leading-6 text-ink-600">
                    No Brief yet. A SAVE Brief is written after scoring, Voice
                    Alignment and time with the ministry&apos;s leadership, by
                    an author with no tie to {org.legal_name}, and approved by a
                    different reviewer who also has none.
                  </p>
                </CardBody>
              </Card>
            ) : (
              <Card>
                <CardBody>
                  <NoDemonstration />
                </CardBody>
              </Card>
            )
          ) : null}

          {demo && view === "approval" ? (
            simulate && donorBriefHref ? (
              <SimulatedApproval
                decision={demo.decision}
                review={review}
                donorBriefHref={donorBriefHref}
                realStatus={realStatus}
              />
            ) : (
              <Card>
                <CardHeader
                  description="How this ministry moves from evidence to a published Brief, and who must act at each step."
                  title="Approval workflow"
                />
                <CardBody>
                  <ProgressList progress={demo.approval} />
                </CardBody>
              </Card>
            )
          ) : null}
        </div>
      </AppShell>
    </div>
  );
}

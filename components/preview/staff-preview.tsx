import Link from "next/link";

import { BriefEditor } from "@/components/brief/brief-editor";
import { BriefPreview } from "@/components/brief/brief-preview";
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
import { toBriefFormData } from "@/lib/brief-shared";
import type { Demonstration } from "@/lib/preview-demonstration";
import {
  demonstrationBrief,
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
  view: StaffPreviewView;
}) {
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
  const title = STAFF_VIEWS.find((item) => item.key === view)?.label ?? "";
  const realStatus = realStatusLabel(preview, demo);
  const verified = demo?.facts.filter((fact) => fact.state === "verified").length ?? 0;
  const pending = demo?.facts.filter((fact) => fact.state === "pending").length ?? 0;

  return (
    <div className="save-root">
      <AppShell
        account={
          review
            ? { name: "SAVE Reviewer", role: "Staff" }
            : {
                name: simulate ? "Demonstration" : "Platform Preview",
                role: simulate ? "Demonstration staff view" : "Read-only, no staff rights",
              }
        }
        groups={groups}
        homeHref={base}
        persona="staff"
        topBar={
          <TopBar
            breadcrumb={[{ label: "SAVE staff" }, { label: title }]}
            status={
              review ? undefined : (
                <Badge tone="risk">
                  {simulate ? "Demonstration: nothing is saved" : "Preview: read-only"}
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
              <StatRow>
                <Stat label="Applications in the queue" value={demo.queue.length + 1} />
                <Stat label="Facts verified" value={verified} />
                <Stat label="Pending the ministry" value={pending} />
                <Stat label={review ? "Risk flags" : "Risk flags (demonstration)"} value={demo.risk_flags.length} />
              </StatRow>
              <Card>
                <CardHeader
                  description="Where this ministry's assessment stands, step by step."
                  title={org.legal_name}
                />
                <CardBody className="space-y-4">
                  <p className="text-sm text-ink-700">
                    {review ? "Status" : "Real status"}: <Badge tone="ink">{realStatus}</Badge>
                  </p>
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
                  review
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
                    <Td>—</Td>
                  </tr>
                  {demo.queue.map((row) => (
                    <tr key={row.name}>
                      <Td>
                        {row.name}{" "}
                        {row.fictional ? <Badge tone="neutral">Fictional example</Badge> : null}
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
                <Stat label={review ? "Status" : "Real status"} value={realStatus} />
                <Stat label="Facts verified" value={verified} />
                <Stat label="Pending the ministry" value={pending} />
                <Stat label={review ? "Risk flags" : "Risk flags (demonstration)"} value={demo.risk_flags.length} />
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
                <CardHeader title={<>Risk flags<DemoTag /></>} />
                <CardBody>
                  <ul className="space-y-3">
                    {demo.risk_flags.map((flag) => (
                      <li key={flag.title}>
                        <Badge tone={flag.severity === "low" ? "neutral" : flag.severity === "medium" ? "clay" : "risk"}>
                          {flag.severity}
                        </Badge>{" "}
                        <span className="font-semibold text-ink-900">{flag.title}</span>
                        <p className="mt-1 text-sm text-ink-600">{flag.detail}</p>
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
                  title={<>SAVE score<DemoTag /></>}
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
            ) : (
              <Card><CardBody><NoDemonstration /></CardBody></Card>
            )
          ) : null}

          {demo && view === "findings" ? (
            <>
              <Card>
                <CardHeader
                  description="Notes drawn from the gathered evidence, each with its source."
                  title={<>Reviewer notes<DemoTag /></>}
                />
                <CardBody>
                  <ul className="space-y-4">
                    {demo.reviewer_notes.map((note) => (
                      <li key={`${note.section}-${note.body}`}>
                        <Badge tone="ink">{note.section}</Badge>
                        <p className="mt-1.5 text-sm leading-6 text-ink-800">{note.body}</p>
                        {note.source ? (
                          <p className="mt-0.5 text-xs text-ink-400">Source: {note.source}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
              <Card>
                <CardHeader title={<>Findings for the ministry<DemoTag /></>} />
                <CardBody>
                  <ul className="space-y-3">
                    {demo.findings.map((finding) => (
                      <li key={finding.title}>
                        <p className="font-semibold text-ink-900">{finding.title}</p>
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
                    <Callout title="The real Brief editor, in demonstration mode" tone="risk">
                      Edit anything to see the donor preview change. Saving and
                      publishing are simulated: nothing is sent to SAVE. The
                      approval shown is simulated too.
                    </Callout>
                  )}
                  <BriefEditor
                    applicationId={brief.application_id}
                    approvedAt={new Date().toISOString()}
                    approvedByEmail={review ? "the second reviewer" : "a second reviewer (simulated)"}
                    demonstration={{ publishedHref: donorBriefHref, quiet: review }}
                    initialData={toBriefFormData(brief)}
                    initialGeneratedAt={brief.generated_at}
                    initialIsStale={false}
                    initialPublicUrl={null}
                    isAuthor={false}
                    org={org}
                  />
                </>
              ) : (
                <>
                  <Callout title="Demonstration draft, never approved or published" tone="risk">
                    This draft shows the Brief editor&apos;s preview. A real Brief
                    needs an author and a different second reviewer, a recorded
                    decision, and publication authorised by the founder. Note: the
                    &quot;Diligence completed&quot; panel below is fixed text in the
                    current product and does not reflect what was actually done.
                  </Callout>
                  <BriefPreview
                    brief={{
                      ...toBriefFormData(brief),
                      generated_at: brief.generated_at,
                      headline: brief.headline ?? org.legal_name,
                    }}
                    org={org}
                  />
                </>
              )
            ) : (
              <Card><CardBody><NoDemonstration /></CardBody></Card>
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


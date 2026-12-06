import { BriefPreview } from "@/components/brief/brief-preview";
import { DemoTag } from "@/components/preview/preview-banner";
import { GatheredFacts, ProgressList } from "@/components/preview/preview-parts";
import { NoDemonstration } from "@/components/preview/ministry-preview";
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
} from "@/components/save/primitives";
import { toBriefFormData } from "@/lib/brief-shared";
import type { Demonstration } from "@/lib/preview-demonstration";
import type { ResolvedPreview } from "@/lib/preview-links";
import { demonstrationBrief } from "@/lib/preview-view-model";

export type StaffPreviewView =
  | "approval"
  | "brief"
  | "findings"
  | "review"
  | "scoring";

const STAFF_VIEWS: { key: StaffPreviewView; label: string }[] = [
  { key: "review", label: "Application review" },
  { key: "scoring", label: "Evaluation and scoring" },
  { key: "findings", label: "Reviewer findings" },
  { key: "brief", label: "SAVE Brief preparation" },
  { key: "approval", label: "Approval workflow" },
];

export function staffPreviewView(view: string | undefined): StaffPreviewView {
  return STAFF_VIEWS.find((item) => item.key === view)?.key ?? "review";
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

export function StaffPreview({
  base,
  demo,
  preview,
  view,
}: {
  base: string;
  demo: Demonstration | null;
  preview: ResolvedPreview;
  view: StaffPreviewView;
}) {
  const href = (key: StaffPreviewView) =>
    key === "review" ? base : `${base}?view=${key}`;
  const groups: NavGroup[] = [
    {
      items: STAFF_VIEWS.map((item) => ({
        active: item.key === view,
        href: href(item.key),
        icon: <Dot />,
        label: item.label,
      })),
      label: preview.organization.legal_name,
    },
  ];
  const brief = demo ? demonstrationBrief(preview, demo) : null;
  const title = STAFF_VIEWS.find((item) => item.key === view)?.label ?? "";

  return (
    <div className="save-root">
      <AppShell
        account={{ name: "Platform Preview", role: "Read-only, no staff rights" }}
        groups={groups}
        homeHref={base}
        persona="staff"
        topBar={
          <TopBar
            breadcrumb={[
              { label: preview.organization.legal_name },
              { label: title },
            ]}
            status={<Badge tone="risk">Preview: read-only</Badge>}
          />
        }
      >
        <PageTitle
          description="One ministry, as SAVE staff see it. Nothing here can be approved, edited, published or deleted."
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

          {demo && view === "review" ? (
            <>
              <StatRow>
                <Stat
                  label="Real application status"
                  value={preview.application?.status ?? "None"}
                />
                <Stat label="Facts verified" value={demo.facts.filter((f) => f.state === "verified").length} />
                <Stat label="Pending the ministry" value={demo.facts.filter((f) => f.state === "pending").length} />
                <Stat label="Risk flags (demonstration)" value={demo.risk_flags.length} />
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
                  description="Illustrative figures to show the scoring screen. They are not computed from this ministry's answers and are not a SAVE score."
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
                    headline: brief.headline ?? preview.organization.legal_name,
                  }}
                  org={preview.organization}
                />
              </>
            ) : (
              <Card><CardBody><NoDemonstration /></CardBody></Card>
            )
          ) : null}

          {demo && view === "approval" ? (
            <Card>
              <CardHeader
                description="How this ministry moves from evidence to a published Brief, and who must act at each step."
                title="Approval workflow"
              />
              <CardBody>
                <ProgressList progress={demo.approval} />
              </CardBody>
            </Card>
          ) : null}
        </div>
      </AppShell>
    </div>
  );
}

import { StageStrip } from "@/components/save/stage-strip";
import { getAssessmentStage } from "@/lib/assessment-stages";
import { SaveBrief } from "@/components/brief/save-brief";
import { InquiryForm } from "@/components/forms/inquiry-form";
import {
  MinistryNav,
  type MinistryNavKey,
} from "@/components/portal/ministry-nav";
import { DemoTag } from "@/components/preview/preview-banner";
import {
  DemonstrationNotice,
  GatheredFacts,
  ProgressList,
  realStatusLabel,
} from "@/components/preview/preview-parts";
import { Badge } from "@/components/save/primitives";
import {
  formatAsOf,
  type Demonstration,
  type PreviewStage,
} from "@/lib/preview-demonstration";
import {
  demonstrationBriefDocument,
  demonstrationValidity,
  type PreviewSubject,
} from "@/lib/preview-view-model";
import { earlierRiskAnswers } from "@/lib/risk-disclosures";
import { vettingStepTitles } from "@/lib/vetting";

export type MinistryPreviewView =
  | "application"
  | "brief"
  | "documents"
  | "findings"
  | "inquiry"
  | "overview"
  | "progress";

const VIEWS: MinistryPreviewView[] = [
  "application",
  "brief",
  "documents",
  "findings",
  "inquiry",
  "overview",
  "progress",
];

/** The portal tab each view sits under; null for the preview-only tabs. */
const NAV_KEY: Record<MinistryPreviewView, MinistryNavKey | null> = {
  application: "vetting",
  brief: null,
  documents: "documents",
  findings: "findings",
  inquiry: "inquiry",
  overview: "overview",
  progress: null,
};

export function ministryPreviewView(
  view: string | undefined,
): MinistryPreviewView {
  return VIEWS.find((item) => item === view) ?? "overview";
}

function Section({
  children,
  eyebrow,
  title,
}: {
  children: React.ReactNode;
  eyebrow: string;
  title?: React.ReactNode;
}) {
  return (
    <section className="rounded-[32px] border border-[#D8D1C3] bg-white p-6 shadow-[0_20px_60px_rgba(26,68,128,0.07)] md:p-8">
      <p className="text-sm font-semibold uppercase tracking-[0.3em] text-[#7088A5]">
        {eyebrow}
      </p>
      {title ? (
        <h2
          className="mt-3 text-2xl"
          style={{ fontFamily: "var(--font-auth-serif)" }}
        >
          {title}
        </h2>
      ) : null}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Finding({ body, title }: { body: string; title: string }) {
  return (
    <li className="rounded-2xl border border-[#E4DCCB] bg-[#FFFDF8] p-4">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 text-sm leading-6 text-[#4F6357]">{body}</p>
    </li>
  );
}

const SECTION_STATE = {
  answered: { label: "Answered", tone: "sage" },
  pending: { label: "Pending: ministry to answer", tone: "clay" },
  simulated: { label: "Demonstration only", tone: "risk" },
} as const;

export function MinistryPreview({
  base,
  demo,
  preview,
  review = false,
  stage = "demo",
  view: requestedView,
}: {
  base: string;
  demo: Demonstration | null;
  preview: PreviewSubject;
  /** The private review view: shown as in real use, without demonstration wording. */
  review?: boolean;
  /** "current": the ministry's real position, so nothing is labelled simulated. */
  stage?: PreviewStage;
  view: MinistryPreviewView;
}) {
  const current = stage === "current";
  // No Brief exists yet in the Current Stage: its address shows the overview.
  const view: MinistryPreviewView =
    requestedView === "brief" && !demo?.brief ? "overview" : requestedView;
  const href = (key: MinistryPreviewView) =>
    key === "overview" ? base : `${base}?view=${key}`;
  const nav = {
    extra: [
      {
        active: view === "progress",
        href: href("progress"),
        label: "Assessment progress",
      },
      ...(demo?.brief
        ? [
            {
              active: view === "brief",
              href: href("brief"),
              label: "SAVE Brief",
            },
          ]
        : []),
    ],
    hrefs: {
      documents: href("documents"),
      findings: href("findings"),
      inquiry: href("inquiry"),
      overview: href("overview"),
      vetting: href("application"),
    },
  };
  const org = preview.organization;
  const realStatus = realStatusLabel(preview, demo);

  if (view === "inquiry") {
    return (
      <InquiryForm
        applicationId={null}
        applicationStatus={preview.application?.status ?? null}
        canPreview={false}
        currentViewMode="ministry"
        earlierRiskAnswers={earlierRiskAnswers({
          ...demo?.inquiry,
          raw_data: demo?.inquiry,
        })}
        initialValues={demo?.inquiry ?? {}}
        previewNav={nav}
        readOnly
        readOnlyHeading={
          current
            ? {
                body: "What the inquiry holds so far, from the ministry's own records. It has not been submitted, so SAVE has not reviewed it. Blank answers are still to come from the ministry.",
                title: "Inquiry, not yet submitted",
              }
            : undefined
        }
        submittedAt={null}
      />
    );
  }

  const brief = demo ? demonstrationBriefDocument(preview, demo) : null;
  if (view === "brief" && demo && brief) {
    return (
      <main className="min-h-screen px-4 py-8">
        <div className="mx-auto mb-4 max-w-6xl space-y-4">
          <MinistryNav active={null} preview={nav} />
          <DemonstrationNotice />
        </div>
        <SaveBrief
          document={brief}
          titleClassName="font-[family-name:var(--font-auth-serif)]"
          validity={demonstrationValidity()}
        />
      </main>
    );
  }

  const findings =
    demo?.findings.filter((item) => item.kind !== "recommendation") ?? [];
  const recommendations =
    demo?.findings.filter((item) => item.kind === "recommendation") ?? [];

  return (
    <main className="min-h-screen px-4 py-8 md:px-6 md:py-10">
      <div className="mx-auto max-w-6xl space-y-8">
        <MinistryNav active={NAV_KEY[view]} preview={nav} />

        {view === "overview" ? (
          <>
            <section className="rounded-[32px] border border-[#D8D1C3] bg-[linear-gradient(135deg,#FFFDF8_0%,#F4EFE4_100%)] p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)] md:p-10">
              <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
                Ministry Portal
              </p>
              <h1
                className="mt-4 text-3xl leading-tight md:text-5xl"
                style={{ fontFamily: "var(--font-auth-serif)" }}
              >
                Welcome, {org.legal_name}
              </h1>
              <p className="mt-4 max-w-3xl text-base leading-8 text-[#4F6357]">
                The ministry&apos;s SAVE home base: where its assessment stands,
                what it has provided, and what happens next.
              </p>
              <p className="mt-3 text-sm text-[#7088A5]">
                {review || current ? "Status" : "Real status"}:{" "}
                <Badge tone="ink">{realStatus}</Badge>
                {current && demo?.current_stage ? (
                  <span className="ml-2">
                    Verified {formatAsOf(demo.current_stage.as_of)}
                  </span>
                ) : null}
              </p>
              {current && demo ? (
                <p className="mt-3 max-w-3xl text-sm leading-6 text-[#4F6357]">
                  {demo.notice}
                </p>
              ) : null}
            </section>

            {demo ? (
              <>
                <div className="grid gap-6 lg:grid-cols-2">
                  <Section eyebrow="Next steps">
                    <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-[#344054]">
                      {demo.next_steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ul>
                  </Section>
                  <Section
                    eyebrow={
                      current
                        ? "Still to come, and from whom"
                        : "Waiting on the ministry"
                    }
                  >
                    <ul className="space-y-2 text-sm leading-6 text-[#344054]">
                      {demo.pending.map((item) => (
                        <li
                          className="flex justify-between gap-4"
                          key={item.item}
                        >
                          <span>{item.item}</span>
                          <span className="shrink-0 text-xs font-semibold text-[#7088A5]">
                            {item.owner}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Section>
                </div>
                <Section
                  eyebrow="Information gathered"
                  title={
                    current
                      ? "Verified from the ministry's own records"
                      : "What SAVE has on file"
                  }
                >
                  <GatheredFacts facts={demo.facts} />
                </Section>
              </>
            ) : (
              <NoDemonstration />
            )}
          </>
        ) : null}

        {view === "progress" ? (
          <Section
            eyebrow="Assessment progress"
            title="Where the assessment stands"
          >
            {demo ? (
              <div className="space-y-5">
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
              </div>
            ) : (
              <NoDemonstration />
            )}
          </Section>
        ) : null}

        {view === "application" ? (
          demo && demo.application_sections.length > 0 ? (
            <Section eyebrow="Complete Application" title="Section by section">
              <p className="text-sm leading-6 text-[#4F6357]">
                {review
                  ? "Each section and where it stands."
                  : "Each section shows whether it is answered from the ministry's own records, still waits on the ministry, or is shown only to demonstrate the screen."}
              </p>
              <ol className="mt-4 space-y-3">
                {demo.application_sections.map((section, index) => (
                  <li
                    className="rounded-2xl border border-[#E4DCCB] bg-[#FFFDF8] px-4 py-3"
                    key={section.title}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold">
                        {index + 1}. {section.title}
                      </span>
                      <Badge tone={SECTION_STATE[section.state].tone}>
                        {SECTION_STATE[section.state].label}
                      </Badge>
                    </div>
                    {section.summary ? (
                      <p className="mt-1 text-sm leading-6 text-[#4F6357]">
                        {section.summary}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            </Section>
          ) : (
            // A ministry that has not reached the Complete Application sees its
            // sections and that they open after the inquiry is approved.
            <Section
              eyebrow="Complete Application"
              title="Opens after SAVE approves the inquiry"
            >
              <p className="text-sm leading-6 text-[#4F6357]">
                The ministry answers these sections, with documents, once its
                inquiry is approved. None has been answered yet.
              </p>
              <ol className="mt-4 grid gap-2 sm:grid-cols-2">
                {vettingStepTitles.map((title, index) => (
                  <li
                    className="flex items-center justify-between gap-3 rounded-2xl border border-[#E4DCCB] bg-[#FFFDF8] px-4 py-3"
                    key={title}
                  >
                    <span className="text-sm font-semibold">
                      {index + 1}. {title}
                    </span>
                    <Badge tone="neutral">Not yet answered</Badge>
                  </li>
                ))}
              </ol>
            </Section>
          )
        ) : null}

        {view === "documents" ? (
          <Section eyebrow="Documents" title="Supporting documents">
            {demo && demo.documents.length > 0 ? (
              <>
                <p className="mb-3 text-sm leading-6 text-[#4F6357]">
                  An inventory only: no document&apos;s contents are shown here.
                </p>
                <ul className="divide-y divide-[#E4DCCB]">
                  {demo.documents.map((doc) => (
                    <li
                      className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
                      key={doc.name}
                    >
                      <div>
                        <p className="text-sm font-semibold">{doc.name}</p>
                        {doc.note ? (
                          <p className="text-xs text-[#7088A5]">{doc.note}</p>
                        ) : null}
                      </div>
                      <Badge
                        tone={
                          doc.status === "uploaded"
                            ? "sage"
                            : doc.status === "on_file"
                              ? "ink"
                              : "clay"
                        }
                      >
                        {doc.status === "uploaded"
                          ? "Uploaded to SAVE"
                          : doc.status === "on_file"
                            ? "On file at the ministry, not yet uploaded"
                            : "Does not exist yet"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <NoDemonstration />
            )}
          </Section>
        ) : null}

        {view === "findings" ? (
          <>
            <Section
              eyebrow="Findings"
              title={
                <>
                  Assessment results
                  {current ? null : <DemoTag />}
                </>
              }
            >
              {findings.length > 0 ? (
                <ul className="space-y-4">
                  {findings.map((finding) => (
                    <Finding
                      body={finding.body}
                      key={finding.title}
                      title={finding.title}
                    />
                  ))}
                </ul>
              ) : current ? (
                <p className="text-sm leading-6 text-[#4F6357]">
                  None yet. SAVE shares its findings and a roadmap with the
                  ministry after the assessment, which has not started.
                </p>
              ) : (
                <NoDemonstration />
              )}
            </Section>
            {recommendations.length > 0 ? (
              <Section
                eyebrow="Recommendations"
                title={
                  <>
                    The ministry&apos;s roadmap
                    <DemoTag />
                  </>
                }
              >
                <ul className="space-y-4">
                  {recommendations.map((item) => (
                    <Finding
                      body={item.body}
                      key={item.title}
                      title={item.title}
                    />
                  ))}
                </ul>
              </Section>
            ) : null}
          </>
        ) : null}
      </div>
    </main>
  );
}

export function NoDemonstration() {
  return (
    <p className="text-sm text-[#7088A5]">
      Nothing to show here yet for this ministry.
    </p>
  );
}

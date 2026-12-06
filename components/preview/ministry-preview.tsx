import { InquiryForm } from "@/components/forms/inquiry-form";
import {
  MinistryNav,
  type MinistryNavKey,
} from "@/components/portal/ministry-nav";
import { DemoTag } from "@/components/preview/preview-banner";
import { GatheredFacts, ProgressList } from "@/components/preview/preview-parts";
import { Badge } from "@/components/save/primitives";
import type { Demonstration } from "@/lib/preview-demonstration";
import type { ResolvedPreview } from "@/lib/preview-links";
import { vettingStepTitles } from "@/lib/vetting";

const VIEWS: Record<string, MinistryNavKey> = {
  application: "vetting",
  documents: "documents",
  findings: "findings",
  inquiry: "inquiry",
  overview: "overview",
};

export function ministryPreviewView(view: string | undefined): MinistryNavKey {
  return VIEWS[view ?? ""] ?? "overview";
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

export function MinistryPreview({
  base,
  demo,
  preview,
  view,
}: {
  base: string;
  demo: Demonstration | null;
  preview: ResolvedPreview;
  view: MinistryNavKey;
}) {
  const nav = {
    hrefs: {
      documents: `${base}?view=documents`,
      findings: `${base}?view=findings`,
      inquiry: `${base}?view=inquiry`,
      overview: base,
      vetting: `${base}?view=application`,
    },
  };
  const formProps = {
    applicationId: null,
    applicationStatus: preview.application?.status ?? null,
    canPreview: false,
    currentViewMode: "ministry" as const,
    previewNav: nav,
    readOnly: true,
    submittedAt: null,
  };

  if (view === "inquiry") {
    return <InquiryForm {...formProps} initialValues={demo?.inquiry ?? {}} />;
  }


  const org = preview.organization;

  return (
    <main className="min-h-screen px-4 py-8 md:px-6 md:py-10">
      <div className="mx-auto max-w-6xl space-y-8">
        <MinistryNav active={view} preview={nav} />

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
                Real application status:{" "}
                <Badge tone="ink">
                  {preview.application?.status ?? "No application"}
                </Badge>
              </p>
            </section>

            {demo ? (
              <>
                <Section
                  eyebrow="Assessment progress"
                  title={<>Where the assessment stands</>}
                >
                  <ProgressList progress={demo.progress} />
                </Section>
                <div className="grid gap-6 lg:grid-cols-2">
                  <Section eyebrow="Next steps">
                    <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-[#344054]">
                      {demo.next_steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ul>
                  </Section>
                  <Section eyebrow="Waiting on the ministry">
                    <ul className="space-y-2 text-sm leading-6 text-[#344054]">
                      {demo.pending.map((item) => (
                        <li className="flex justify-between gap-4" key={item.item}>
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
                  title="What SAVE has on file"
                >
                  <GatheredFacts facts={demo.facts} />
                </Section>
              </>
            ) : (
              <NoDemonstration />
            )}
          </>
        ) : null}

        {view === "vetting" ? (
          // The Complete Application form still pre-selects answers (marital
          // status, accountability, syncretism, self-scores). Rendered for a
          // ministry that has not answered, those defaults would read as its
          // answers, so the preview lists the sections and their status instead.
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
        ) : null}

        {view === "documents" ? (
          <Section eyebrow="Documents" title="Supporting documents">
            {demo && demo.documents.length > 0 ? (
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
            ) : (
              <NoDemonstration />
            )}
          </Section>
        ) : null}

        {view === "findings" ? (
          <Section
            eyebrow="Findings and roadmap"
            title={
              <>
                Assessment results
                <DemoTag />
              </>
            }
          >
            {demo && demo.findings.length > 0 ? (
              <ul className="space-y-4">
                {demo.findings.map((finding) => (
                  <li
                    className="rounded-2xl border border-[#E4DCCB] bg-[#FFFDF8] p-4"
                    key={finding.title}
                  >
                    <p className="font-semibold">{finding.title}</p>
                    <p className="mt-1 text-sm leading-6 text-[#4F6357]">
                      {finding.body}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <NoDemonstration />
            )}
          </Section>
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

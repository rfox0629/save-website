import Link from "next/link";

import { BriefSummary } from "@/components/brief/brief-summary";
import { SaveBrief } from "@/components/brief/save-brief";
import { DonorHome } from "@/components/dashboard/donor-home";
import { DonorNav } from "@/components/donors/donor-nav";
import { NoDemonstration } from "@/components/preview/ministry-preview";
import { DemoTag } from "@/components/preview/preview-banner";
import { DemonstrationNotice } from "@/components/preview/preview-parts";
import type { Demonstration, PreviewStage } from "@/lib/preview-demonstration";
import {
  DEMONSTRATION_SLUG,
  demonstrationBriefCard,
  demonstrationBriefDocument,
  demonstrationBriefSummary,
  demonstrationValidity,
  type PreviewSubject,
} from "@/lib/preview-view-model";
import { formatDay, VALIDITY_LABEL } from "@/lib/validity";

export type DonorPreviewView = "brief" | "library" | "ministry" | "summary";

export function donorPreviewView(view: string | undefined): DonorPreviewView {
  return view === "brief" || view === "ministry" || view === "summary"
    ? view
    : "library";
}

function Panel({
  children,
  title,
}: {
  children: React.ReactNode;
  title: React.ReactNode;
}) {
  return (
    <section className="rounded-[28px] border border-[#D8D1C3] bg-[#FFFDF8] p-6 shadow-[0_18px_40px_rgba(26,68,128,0.06)] md:p-8">
      <h2
        className="text-xl text-[#1A4480] md:text-2xl"
        style={{ fontFamily: "var(--font-auth-serif)" }}
      >
        {title}
      </h2>
      <div className="mt-4 text-sm leading-7 text-[#344054]">{children}</div>
    </section>
  );
}

export function DonorPreview({
  base,
  demo,
  preview,
  stage = "demo",
  view,
}: {
  base: string;
  demo: Demonstration | null;
  preview: PreviewSubject;
  /**
   * The private review view. The library card no longer carries any wording
   * of its own, so both views render it the same way.
   */
  review?: boolean;
  /** "current": the ministry's real position: no Brief, so nothing in the library. */
  stage?: PreviewStage;
  view: DonorPreviewView;
}) {
  const current = stage === "current";
  const card = demo ? demonstrationBriefCard(preview, demo) : null;
  const brief = demo ? demonstrationBriefDocument(preview, demo) : null;
  const summary = demo ? demonstrationBriefSummary(preview, demo) : null;
  const org = preview.organization;
  const href = (key: DonorPreviewView) =>
    key === "library"
      ? base
      : key === "brief"
        ? `${base}?view=brief&slug=${DEMONSTRATION_SLUG}`
        : `${base}?view=${key}`;
  const nav = (
    <DonorNav
      canPreview={false}
      currentViewMode="donor"
      email={null}
      previewHomeHref={base}
      previewLinks={
        card
          ? [
              {
                active: view === "ministry",
                href: href("ministry"),
                label: `${org.legal_name} profile`,
              },
              {
                active: view === "summary",
                href: href("summary"),
                label: "Public summary",
              },
              {
                active: view === "brief",
                href: href("brief"),
                label: "Full SAVE Brief",
              },
            ]
          : undefined
      }
    />
  );

  if (view === "brief" && brief) {
    return (
      <main className="min-h-screen px-4 py-8">
        <div className="mx-auto mb-4 max-w-4xl space-y-4">
          {nav}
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

  if (view === "summary" && demo && summary) {
    // What anyone reads without an account (M-12).
    return (
      <main className="min-h-screen px-4 py-8">
        <div className="mx-auto mb-4 max-w-4xl space-y-4">
          {nav}
          <DemonstrationNotice />
        </div>
        <BriefSummary
          linkMethodology={false}
          summary={summary}
          titleClassName="font-[family-name:var(--font-auth-serif)]"
        >
          <p className="text-sm leading-6 text-[#344054]">
            The full Brief is for registered donors.
          </p>
          <Link
            className="mt-4 inline-flex rounded-full bg-[#1A4480] px-5 py-2.5 text-sm font-semibold text-white"
            href={href("brief")}
          >
            Read the full Brief
          </Link>
        </BriefSummary>
      </main>
    );
  }

  if (view === "ministry" && demo && card) {
    const findings = demo.findings.filter(
      (item) => item.kind !== "recommendation",
    );
    const registry = [
      org.dba_name && org.dba_name !== org.legal_name
        ? `Doing business as ${org.dba_name}`
        : null,
      org.entity_type,
      org.state_of_incorporation
        ? `Incorporated in ${org.state_of_incorporation}`
        : null,
      org.year_founded ? `Founded ${org.year_founded}` : null,
      org.ein ? `EIN ${org.ein}` : null,
    ].filter(Boolean);

    return (
      <main className="min-h-screen px-4 py-8 md:px-6 md:py-10">
        <div className="mx-auto max-w-5xl space-y-6">
          {nav}
          <DemonstrationNotice />

          <section className="rounded-[32px] border border-[#D8D1C3] bg-[linear-gradient(135deg,#FFFDF8_0%,#F4EFE4_100%)] p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)] md:p-10">
            <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
              Ministry profile
            </p>
            <h1
              className="mt-3 text-3xl leading-tight text-[#1A4480] md:text-5xl"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              {org.legal_name}
            </h1>
            <p className="mt-3 text-sm text-[#4F6357]">
              {registry.join(" · ")}
            </p>
            {org.primary_focus.length ? (
              <p className="mt-1 text-sm text-[#4F6357]">
                Focus: {org.primary_focus.join(", ")}
                {org.geographic_scope.length
                  ? ` · ${org.geographic_scope.join(", ")}`
                  : ""}
              </p>
            ) : null}

            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-[#E4DCCB] bg-white/80 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#7088A5]">
                  Recommendation
                </p>
                <p className="mt-1 text-lg font-semibold text-[#1A4480]">
                  {card.recommendation ?? "Recommendation pending"}
                </p>
                <DemoTag />
              </div>
              <div className="rounded-2xl border border-[#E4DCCB] bg-white/80 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#7088A5]">
                  Assessment status
                </p>
                <p className="mt-1 text-lg font-semibold text-[#1A4480]">
                  {VALIDITY_LABEL[card.validity.status]}
                </p>
                <p className="mt-1 text-sm text-[#4F6357]">
                  Assessed {formatDay(card.validity.assessedOn)}. Next review{" "}
                  {formatDay(card.validity.nextReviewOn)}.
                </p>
                <DemoTag />
              </div>
            </div>

            <Link
              className="mt-6 inline-flex rounded-full bg-[#1A4480] px-5 py-2.5 text-sm font-semibold text-white"
              href={href("brief")}
            >
              Read the SAVE Brief
            </Link>
          </section>

          <div className="grid gap-6 md:grid-cols-2">
            <Panel
              title={
                <>
                  Strengths
                  <DemoTag />
                </>
              }
            >
              <ul className="list-disc space-y-2 pl-5">
                {(brief?.commendations ?? []).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Panel>
            <Panel
              title={
                <>
                  Cautions
                  <DemoTag />
                </>
              }
            >
              <ul className="list-disc space-y-2 pl-5">
                {(brief?.cautions ?? []).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Panel>
          </div>

          {findings.length ? (
            <Panel
              title={
                <>
                  Assessment findings
                  <DemoTag />
                </>
              }
            >
              <ul className="space-y-4">
                {findings.map((finding) => (
                  <li key={finding.title}>
                    <p className="font-semibold text-[#1A4480]">
                      {finding.title}
                    </p>
                    <p>{finding.body}</p>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          {demo.risk_flags.length ? (
            <Panel
              title={
                <>
                  What a donor should weigh
                  <DemoTag />
                </>
              }
            >
              <ul className="space-y-4">
                {demo.risk_flags.map((flag) => (
                  <li key={flag.title}>
                    <p className="font-semibold text-[#1A4480]">
                      {flag.title}{" "}
                      <span className="text-xs uppercase tracking-wide text-[#7088A5]">
                        {flag.severity}
                      </span>
                    </p>
                    <p>{flag.detail}</p>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          {demo.donor_recommendations.length ? (
            <Panel
              title={
                <>
                  Recommendations for donors
                  <DemoTag />
                </>
              }
            >
              <ul className="list-disc space-y-2 pl-5">
                {demo.donor_recommendations.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      </main>
    );
  }

  if (current) {
    // What a donor really sees today: no SAVE Brief for this ministry, so it
    // is not in the library.
    return (
      <main className="min-h-screen px-4 py-8 md:px-6 md:py-10">
        <div className="mx-auto max-w-6xl space-y-8">
          {nav}
          <DonorHome briefHrefPrefix={`${base}?view=brief&slug=`} briefs={[]} />
          <Panel title={`Why ${org.legal_name} is not listed`}>
            <p>
              SAVE has not published a Brief for {org.legal_name}. Its
              assessment is at this stage: {demo?.real_status ?? "not started"}.
            </p>
            <p className="mt-2">
              A ministry appears here only after an author with no tie to it
              writes its SAVE Brief, a different reviewer with no tie approves
              it, SAVE records a formal decision, and publication is authorized.
            </p>
          </Panel>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen px-4 py-8 md:px-6 md:py-10">
      <div className="mx-auto max-w-6xl space-y-8">
        {nav}
        <DemonstrationNotice />
        {card ? (
          <DonorHome
            briefHrefPrefix={`${base}?view=brief&slug=`}
            briefs={[card]}
          />
        ) : (
          <NoDemonstration />
        )}
      </div>
    </main>
  );
}

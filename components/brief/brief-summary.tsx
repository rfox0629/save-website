import type { ReactNode } from "react";

import {
  BriefFacts,
  BulletList,
  SectionTitle,
} from "@/components/brief/save-brief";
import { ASSESSMENT_STAGES } from "@/lib/assessment-stages";
import type { PublicBriefSummary } from "@/lib/donor-brief-view";

/**
 * The public summary of a SAVE Brief (founder decision M-12): what anyone may
 * read without an account. It takes only a `PublicBriefSummary`, which carries
 * nothing it does not show, and says plainly what the full Brief adds.
 */
export function BriefSummary({
  children,
  linkMethodology = true,
  summary,
  titleClassName,
}: {
  /** How this reader gets to the full Brief. */
  children?: ReactNode;
  /** Off in a preview, whose links all stay inside it. */
  linkMethodology?: boolean;
  summary: PublicBriefSummary;
  titleClassName?: string;
}) {
  const { cautions, organization, recommendation } = summary;
  const more = cautions.count - 1;
  const inFullBrief = [
    more > 0
      ? `${more} more ${more === 1 ? "area" : "areas"} for donor awareness`
      : null,
    summary.includesVoiceAlignment
      ? "Voice Alignment: SAVE's summary of whether people inside and outside the ministry describe it the same way"
      : null,
    "The result of each external check, and what it means",
    "The diligence record",
  ].filter((item): item is string => item !== null);

  return (
    <article
      className="mx-auto w-full max-w-4xl rounded-[28px] border border-[#E3DCCF] bg-white px-6 py-8 text-[#0E2E5C] shadow-[0_20px_60px_rgba(26,68,128,0.06)] md:px-10 md:py-10"
      data-brief-summary=""
    >
      <header className="border-b border-[#E8E0D2] pb-6">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#8A6414]">
          SAVE Brief: public summary
        </p>
        <h1
          className={`${titleClassName ?? ""} mt-3 text-[32px] font-semibold leading-tight text-[#1A4480]`}
        >
          {organization.name}
        </h1>
        {summary.headline && summary.headline !== organization.name ? (
          <p className="mt-2 text-lg text-[#475A4F]">{summary.headline}</p>
        ) : null}
        <BriefFacts organization={organization} validity={summary.validity} />
      </header>

      <div className="space-y-9 py-8">
        <section>
          <SectionTitle>Recommendation</SectionTitle>
          <div className="mt-3 rounded-2xl bg-[#F4EFE4] px-6 py-5">
            <p className="text-2xl font-semibold text-[#1A4480]">
              {recommendation.level ?? "Recommendation pending"}
            </p>
            <p className="mt-3 text-[15px] leading-7 text-[#475A4F]">
              {recommendation.rationale}
            </p>
          </div>
        </section>

        {summary.summary ? (
          <section>
            <SectionTitle>Ministry summary</SectionTitle>
            <p className="mt-3 text-[15px] leading-7 text-[#344054]">
              {summary.summary}
            </p>
          </section>
        ) : null}

        {summary.commendations.length > 0 ? (
          <section>
            <SectionTitle>What we found commendable</SectionTitle>
            <BulletList items={summary.commendations} />
          </section>
        ) : null}

        {cautions.first ? (
          <section data-summary-cautions={cautions.count}>
            <SectionTitle>Areas for donor awareness</SectionTitle>
            <BulletList items={[cautions.first]} />
            {more > 0 ? (
              <p className="mt-3 text-sm font-semibold text-[#1A4480]">
                This is 1 of {cautions.count}. The full Brief has the other{" "}
                {more === 1 ? "one" : more}.
              </p>
            ) : null}
          </section>
        ) : null}

        <section>
          <SectionTitle>How SAVE assessed it</SectionTitle>
          <p className="mt-3 text-[15px] leading-7 text-[#344054]">
            SAVE assesses every ministry in the same five stages:
          </p>
          <ol className="mt-3 grid gap-2 text-sm text-[#344054] sm:grid-cols-2">
            {ASSESSMENT_STAGES.map((stage) => (
              <li key={stage.id}>
                {stage.number}. {stage.name}
              </li>
            ))}
          </ol>
          <p className="mt-4 text-[15px] leading-7 text-[#344054]">
            {summary.checksRun.length > 0
              ? `External checks run: ${summary.checksRun.join(", ")}.`
              : "No external check was run for this Brief."}
          </p>
        </section>

        <section className="rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-6 py-5">
          <SectionTitle>In the full Brief</SectionTitle>
          <BulletList items={inFullBrief} />
          {children ? <div className="mt-5">{children}</div> : null}
        </section>
      </div>

      <footer className="border-t border-[#E8E0D2] pt-5">
        <SectionTitle>About this Brief</SectionTitle>
        <p className="mt-2 text-sm leading-6 text-[#5B7088]">
          {summary.about}{" "}
          {linkMethodology ? (
            <a className="underline underline-offset-4" href="/methodology">
              How SAVE assesses ministries
            </a>
          ) : null}
        </p>
      </footer>
    </article>
  );
}

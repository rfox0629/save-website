import {
  NO_FINDINGS_NOTE,
  type DonorBriefDocument,
  type DonorCheckResult,
} from "@/lib/donor-brief-view";
import { formatDay, VALIDITY_LABEL, type BriefValidity } from "@/lib/validity";

/**
 * The SAVE Brief (founder decision F-4): one layout for the second reviewer's
 * approval, the donor library, the public Brief page and the printed export.
 *
 * It takes only a `DonorBriefDocument`, never a database row, so it cannot
 * show anything the approver did not see: donors are given the approved
 * version's snapshot, the approver the same document built live.
 */

const RESULT_CLASS: Record<DonorCheckResult, string> = {
  "No findings": "border-slate-200 bg-slate-50 text-slate-700",
  "Not performed": "border-slate-200 bg-white text-slate-500",
  "Potential concern": "border-amber-300 bg-amber-50 text-amber-900",
  Verified: "border-emerald-200 bg-emerald-50 text-emerald-800",
};

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-xs font-semibold uppercase tracking-[0.22em] text-[#7088A5]">
      {children}
    </h2>
  );
}

export function BulletList({ items }: { items: string[] }) {
  return (
    <ul className="mt-3 space-y-2 text-[15px] leading-7 text-[#344054]">
      {items.map((item, index) => (
        <li className="ml-5 list-disc pl-1" key={`${index}-${item}`}>
          {item}
        </li>
      ))}
    </ul>
  );
}

/**
 * Who the ministry is, and how long the assessment stands. The dates follow
 * SAVE's decision, so a Brief not yet decided on, and an earlier version in the
 * history, say what the date will be instead.
 */
export function BriefFacts({
  organization,
  validity,
}: {
  organization: DonorBriefDocument["organization"];
  validity: BriefValidity | null;
}) {
  const facts = [
    { label: "Location", value: organization.location },
    {
      label: "Founded",
      value: organization.founded ? String(organization.founded) : null,
    },
    {
      label: "Focus",
      value:
        organization.focus.length > 0 ? organization.focus.join(", ") : null,
    },
    {
      label: "Assessed",
      value: validity
        ? formatDay(validity.assessedOn)
        : "The date of SAVE's decision",
    },
    {
      label: "Next review",
      value: validity ? formatDay(validity.nextReviewOn) : null,
    },
    {
      label: "Status",
      value: validity ? VALIDITY_LABEL[validity.status] : null,
    },
  ].filter((fact): fact is { label: string; value: string } =>
    Boolean(fact.value),
  );

  return (
    <>
      <dl
        className="mt-5 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2"
        data-brief-status={validity?.status}
      >
        {facts.map((fact) => (
          <div className="flex gap-3" key={fact.label}>
            <dt className="w-24 shrink-0 text-[#7088A5]">{fact.label}</dt>
            <dd className="text-[#344054]">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {validity?.status === "review_due" ? (
        <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          This assessment is more than twelve months old and is due for review.
        </p>
      ) : null}
    </>
  );
}

export function SaveBrief({
  document,
  draft = false,
  titleClassName,
  validity = null,
}: {
  document: DonorBriefDocument;
  /** Marks every screen and printed page as an unapproved draft. */
  draft?: boolean;
  titleClassName?: string;
  /** From SAVE's decision; left out where there is none to show. */
  validity?: BriefValidity | null;
}) {
  const { organization, recommendation } = document;

  return (
    <article
      className="relative mx-auto w-full max-w-4xl rounded-[28px] border border-[#E3DCCF] bg-white px-6 py-8 text-[#0E2E5C] shadow-[0_20px_60px_rgba(26,68,128,0.06)] md:px-10 md:py-10 print:max-w-none print:rounded-none print:border-0 print:px-0 print:py-0 print:shadow-none"
      data-save-brief=""
    >
      {draft ? (
        <>
          <p
            className="mb-6 rounded-xl border border-[#E7B4B4] bg-[#FDF2F2] px-4 py-2 text-center text-sm font-semibold tracking-[0.14em] text-[#9B2C2C]"
            data-brief-draft=""
          >
            DRAFT — not approved
          </p>
          {/* Repeated on every printed page. */}
          <div
            aria-hidden
            className="pointer-events-none fixed inset-x-0 top-0 hidden text-center text-[11px] font-semibold tracking-[0.18em] text-[#9B2C2C] print:block"
          >
            DRAFT — not approved
          </div>
        </>
      ) : null}

      <header className="border-b border-[#E8E0D2] pb-6 print:break-inside-avoid-page">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#B7862B]">
          SAVE Brief
        </p>
        <h1
          className={`${titleClassName ?? ""} mt-3 text-[32px] font-semibold leading-tight text-[#1A4480]`}
        >
          {organization.name}
        </h1>
        {document.headline && document.headline !== organization.name ? (
          <p className="mt-2 text-lg text-[#475A4F]">{document.headline}</p>
        ) : null}
        <BriefFacts organization={organization} validity={validity} />
      </header>

      <div className="space-y-9 py-8">
        <section className="print:break-inside-avoid-page">
          <SectionTitle>Recommendation</SectionTitle>
          <div className="mt-3 rounded-2xl bg-[#F4EFE4] px-6 py-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-2xl font-semibold text-[#1A4480]">
                {recommendation.level ?? "Recommendation pending"}
              </p>
            </div>
            <p className="mt-3 text-[15px] leading-7 text-[#475A4F]">
              {recommendation.rationale}
            </p>
          </div>
        </section>

        <section className="print:break-inside-avoid-page">
          <SectionTitle>Ministry summary</SectionTitle>
          <p className="mt-3 text-[15px] leading-7 text-[#344054]">
            {document.summary ??
              "The ministry summary has not been written yet."}
          </p>
        </section>

        <section className="print:break-inside-avoid-page">
          <SectionTitle>What we found commendable</SectionTitle>
          {document.commendations.length > 0 ? (
            <BulletList items={document.commendations} />
          ) : (
            <p className="mt-3 text-[15px] text-[#7088A5]">
              No commendations have been written yet.
            </p>
          )}
        </section>

        {document.cautions.length > 0 ? (
          <section className="print:break-inside-avoid-page">
            <SectionTitle>Areas for donor awareness</SectionTitle>
            <BulletList items={document.cautions} />
          </section>
        ) : null}

        {document.voiceAlignment ? (
          <section className="print:break-inside-avoid-page">
            <SectionTitle>Voice Alignment</SectionTitle>
            <p className="mt-3 text-[15px] leading-7 text-[#344054]">
              {document.voiceAlignment}
            </p>
          </section>
        ) : null}

        <section className="print:break-inside-avoid-page">
          <SectionTitle>External checks</SectionTitle>
          <p className="mt-2 text-sm text-[#7088A5]">
            {document.externalChecks.asOf
              ? `What SAVE checked in public records, as of ${document.externalChecks.asOf}`
              : "What SAVE checked in public records"}
          </p>
          <table className="mt-3 w-full text-left text-sm">
            <tbody>
              {document.externalChecks.rows.map((row) => (
                <tr
                  className="border-b border-[#EEE7DA] align-top last:border-0"
                  data-check-result={row.result}
                  key={row.label}
                >
                  <th
                    className="w-40 py-3 pr-4 font-semibold text-[#1A4480]"
                    scope="row"
                  >
                    {row.label}
                  </th>
                  <td className="py-3">
                    <span
                      className={`mr-2 inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${RESULT_CLASS[row.result]}`}
                    >
                      {row.result}
                    </span>
                    <span className="text-[#344054]">{row.sentence}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs leading-5 text-[#7088A5]">
            {NO_FINDINGS_NOTE}
          </p>
        </section>

        {document.diligence && document.diligence.length > 0 ? (
          <section className="print:break-inside-avoid-page">
            <SectionTitle>Diligence on record</SectionTitle>
            <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              {document.diligence.map((item) => (
                <li
                  className="flex items-center gap-3"
                  data-diligence-done={item.done ? "true" : "false"}
                  key={item.label}
                >
                  {item.done ? (
                    <span
                      aria-hidden
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#EAF0F8] text-xs text-[#1A4480]"
                    >
                      ✓
                    </span>
                  ) : (
                    <span
                      aria-hidden
                      className="h-5 w-5 shrink-0 rounded-full border border-dashed border-slate-300"
                    />
                  )}
                  <span
                    className={item.done ? "text-[#344054]" : "text-slate-400"}
                  >
                    {item.label}
                    <span className="sr-only">
                      {item.done ? " (on record)" : " (not yet on record)"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      <footer className="border-t border-[#E8E0D2] pt-5 print:break-inside-avoid-page">
        <SectionTitle>About this Brief</SectionTitle>
        <p className="mt-2 text-sm leading-6 text-[#7088A5]">
          {document.about}
        </p>
      </footer>
    </article>
  );
}

import Link from "next/link";

import type { PublishedBriefCard } from "@/lib/donor-brief-view";
import { formatDay, VALIDITY_LABEL } from "@/lib/validity";

type DonorHomeProps = {
  briefs: PublishedBriefCard[];
  /** Where a Brief opens: the slug is appended. A Platform Preview keeps it inside the preview. */
  briefHrefPrefix?: string;
};

function getRecommendationClass(level: string | null) {
  if (level === "Strongly Recommended" || level === "Recommended") {
    return "border-blue-200 bg-blue-50 text-blue-900";
  }

  if (level === "Recommended with Conditions") {
    return "border-amber-200 bg-amber-50 text-amber-900";
  }

  if (level === "Not Recommended") {
    return "border-rose-200 bg-rose-50 text-rose-900";
  }

  return "border-slate-200 bg-slate-50 text-slate-700";
}

/**
 * The donor library (founder decision F-6). Each card is a short pointer to
 * the approved Brief: name, recommendation, focus, location, when it was
 * assessed and is next due for review (M-5), and the first sentence of the
 * approved summary. Detailed findings are read in the Brief itself, in the
 * approved words; the library shows no counts, scores or flags.
 */
export function DonorHome({
  briefHrefPrefix = "/donors/",
  briefs,
}: DonorHomeProps) {
  return (
    <div className="space-y-8">
      <section className="rounded-[32px] border border-[#D8D1C3] bg-[linear-gradient(135deg,#FFFDF8_0%,#F4EFE4_100%)] p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)] md:p-10">
        <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
          Donor Access
        </p>
        <h1
          className="mt-4 text-4xl leading-tight text-[#1A4480] md:text-5xl"
          style={{ fontFamily: "var(--font-auth-serif)" }}
        >
          Assessed Ministries
        </h1>
        <p className="mt-4 max-w-3xl text-base leading-8 text-[#4F6357]">
          Review each ministry in a clean decision-ready format. Start with the
          highest-signal summary, then expand only where deeper diligence is
          needed.
        </p>
      </section>

      {briefs.length === 0 ? (
        <section className="rounded-[32px] border border-dashed border-[#D8D1C3] bg-[#FFFDF8] px-8 py-14 text-center shadow-[0_20px_60px_rgba(26,68,128,0.05)]">
          <p
            className="text-3xl text-[#1A4480]"
            style={{ fontFamily: "var(--font-auth-serif)" }}
          >
            The first assessed ministries will be listed here soon.
          </p>
        </section>
      ) : (
        <section className="grid gap-5 md:grid-cols-2">
          {briefs.map((brief) => (
            <article
              className="flex flex-col rounded-[28px] border border-[#D8D1C3] bg-white p-6 shadow-[0_20px_60px_rgba(26,68,128,0.06)]"
              data-library-card=""
              key={brief.slug}
            >
              <h2
                className="text-[22px] leading-7 text-[#1A4480]"
                style={{ fontFamily: "var(--font-auth-serif)" }}
              >
                {brief.name}
              </h2>
              <p className="mt-1 text-sm text-[#7088A5]">
                {[brief.location, brief.focus.join(", ")]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {brief.recommendation ? (
                  <span
                    className={`rounded-full border px-3 py-1 text-xs font-semibold ${getRecommendationClass(
                      brief.recommendation,
                    )}`}
                  >
                    {brief.recommendation}
                  </span>
                ) : null}
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                    brief.validity.status === "review_due"
                      ? "border-amber-300 bg-amber-50 text-amber-900"
                      : "border-[#E5DED1] bg-[#FBF8F2] text-[#4F6357]"
                  }`}
                  data-brief-status={brief.validity.status}
                >
                  {VALIDITY_LABEL[brief.validity.status]}
                </span>
              </div>
              <p className="mt-3 text-xs leading-5 text-[#4F6357]">
                Assessed {formatDay(brief.validity.assessedOn)} · Next review{" "}
                {formatDay(brief.validity.nextReviewOn)}
              </p>
              {brief.summary ? (
                <p className="mt-4 text-[15px] leading-7 text-[#4F6357]">
                  {brief.summary}
                </p>
              ) : null}
              <Link
                className="mt-5 inline-flex self-start text-sm font-semibold text-[#1A4480] hover:underline"
                href={`${briefHrefPrefix}${brief.slug}`}
              >
                Read the Brief →
              </Link>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}

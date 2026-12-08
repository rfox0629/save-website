import Link from "next/link";

import { BarHeight, PREVIEW_BAR_ID } from "@/components/preview/bar-height";
import { formatAsOf, type PreviewStage } from "@/lib/preview-demonstration";

/** Shown at the top of every public preview page of the demonstration. */
export const DEMONSTRATION_HEADING =
  "Demonstration — Not an Official SAVE Assessment.";

export type PreviewPerspective = "donor" | "ministry" | "staff";

export const PERSPECTIVES: { key: PreviewPerspective; label: string }[] = [
  { key: "ministry", label: "Ministry" },
  { key: "staff", label: "Staff" },
  { key: "donor", label: "Donor" },
];

export const STAGES: { key: PreviewStage; label: string }[] = [
  { key: "current", label: "Current stage" },
  { key: "demo", label: "Completed experience (demo)" },
];

export function isPreviewPerspective(value: string): value is PreviewPerspective {
  return PERSPECTIVES.some((item) => item.key === value);
}

function pillClass(active: boolean, tone: "dark" | "light") {
  if (tone === "light") {
    return active
      ? "bg-[#1A4480] text-white"
      : "border border-[#D8D1C3] text-[#1A4480] hover:bg-[#EBE4D5]";
  }
  return active
    ? "bg-white text-[#0E2E5C]"
    : "border border-white/40 hover:bg-white/10";
}

/**
 * The bar at the top of every preview page: which state this is, one tap to
 * the other state, and one tap to any other perspective. Every link stays
 * inside `root`. The Current Stage is the ministry's real position; the
 * completed experience is a demonstration and always says so. In the private
 * review view the bar is quieter, as a staff member's own bar would be.
 */
export function PerspectiveSwitcher({
  active,
  asOf,
  organizationName,
  review = false,
  root = "/preview",
  stage = "demo",
}: {
  active: PreviewPerspective | null;
  /** The Current Stage's verification date, YYYY-MM-DD. */
  asOf?: string | null;
  organizationName: string;
  review?: boolean;
  root?: string;
  stage?: PreviewStage;
}) {
  const tone = review ? "light" : "dark";
  const perspective = active ?? "ministry";

  const controls = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
      <nav aria-label="Preview state" className="flex items-center gap-1.5">
        {STAGES.map((item) => (
          <Link
            aria-current={item.key === stage ? "page" : undefined}
            className={`rounded-full px-3 py-1 font-semibold transition ${pillClass(item.key === stage, tone)}`}
            href={`${root}/${item.key}/${perspective}`}
            key={item.key}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      <nav aria-label="Viewing as" className="flex items-center gap-1.5">
        <span className="mr-1 font-semibold">Viewing as:</span>
        {PERSPECTIVES.map((item) => (
          <Link
            aria-current={item.key === active ? "page" : undefined}
            className={`rounded-full px-3 py-1 font-semibold transition ${pillClass(item.key === active, tone)}`}
            href={`${root}/${stage}/${item.key}`}
            key={item.key}
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </div>
  );

  const currentLine = asOf
    ? `Current stage, verified ${formatAsOf(asOf)}`
    : "Current stage";

  if (review) {
    return (
      <>
        <BarHeight initial="59px" targetId={PREVIEW_BAR_ID} />
        <div
          className="sticky top-0 z-50 border-b border-[#D8D1C3] bg-[#FFFDF8]/95 px-4 py-2 text-[#1A4480] backdrop-blur print:hidden"
          data-testid="review-switcher"
          id={PREVIEW_BAR_ID}
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <div className="min-w-0">
              <p
                className="text-base font-semibold"
                style={{ fontFamily: "var(--font-auth-serif)" }}
              >
                SAVE Standard
              </p>
              <p className="text-[12px] text-[#7088A5]" data-testid="stage-label">
                {stage === "current"
                  ? currentLine
                  : "Completed experience: a demonstration, not an official SAVE assessment"}
              </p>
            </div>
            {controls}
          </div>
        </div>
      </>
    );
  }

  if (stage === "current") {
    return (
      <>
        <BarHeight initial="100px" targetId={PREVIEW_BAR_ID} />
        <div
          aria-label="Current stage"
          className="sticky top-0 z-50 border-b border-[#0E2E5C] bg-[#1A4480] px-4 py-2.5 text-white shadow-md print:hidden"
          data-testid="preview-banner"
          id={PREVIEW_BAR_ID}
          role="region"
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <div className="min-w-0">
              <p className="text-[15px] font-bold leading-snug tracking-wide md:text-base">
                <Link className="hover:underline" href="/preview">
                  {currentLine}
                </Link>
              </p>
              <p className="text-[12.5px] leading-snug text-white/90">
                {organizationName}&apos;s real position in the SAVE process.
                Nothing here is simulated, and nothing has been submitted,
                scored or approved.
              </p>
            </div>
            {controls}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <BarHeight initial="100px" targetId={PREVIEW_BAR_ID} />
      <div
        aria-label="Demonstration preview"
        className="sticky top-0 z-50 border-b border-[#5c1414] bg-[#7f1d1d] px-4 py-2.5 text-white shadow-md print:hidden"
        data-testid="preview-banner"
        id={PREVIEW_BAR_ID}
        role="region"
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <p className="text-[15px] font-bold leading-snug tracking-wide md:text-base">
              <Link className="hover:underline" href="/preview">
                {DEMONSTRATION_HEADING}
              </Link>
            </p>
            <p className="text-[12.5px] leading-snug text-white/90">
              {organizationName} has not received formal SAVE approval. Every
              score, recommendation, approval and decision shown is simulated.
            </p>
          </div>
          {controls}
        </div>
      </div>
    </>
  );
}

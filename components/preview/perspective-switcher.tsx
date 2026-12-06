import Link from "next/link";

/** Shown at the top of every public preview page. */
export const DEMONSTRATION_HEADING =
  "Demonstration — Not an Official SAVE Assessment.";

export type PreviewPerspective = "donor" | "ministry" | "staff";

export const PERSPECTIVES: { key: PreviewPerspective; label: string }[] = [
  { key: "ministry", label: "Ministry" },
  { key: "staff", label: "Staff" },
  { key: "donor", label: "Donor" },
];

export function isPreviewPerspective(value: string): value is PreviewPerspective {
  return PERSPECTIVES.some((item) => item.key === value);
}

/**
 * The bar at the top of every public preview page: what this is, and one tap
 * to any other perspective. Every link stays inside /preview.
 */
export function PerspectiveSwitcher({
  active,
  organizationName,
}: {
  active: PreviewPerspective | null;
  organizationName: string;
}) {
  return (
    <div
      className="sticky top-0 z-50 border-b border-[#5c1414] bg-[#7f1d1d] px-4 py-2.5 text-white shadow-md print:hidden"
      data-testid="preview-banner"
      role="region"
      aria-label="Demonstration preview"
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
        <nav aria-label="Viewing as" className="flex items-center gap-1.5 text-[13px]">
          <span className="mr-1 font-semibold">Viewing as:</span>
          {PERSPECTIVES.map((item) => (
            <Link
              aria-current={item.key === active ? "page" : undefined}
              className={`rounded-full px-3 py-1 font-semibold transition ${
                item.key === active
                  ? "bg-white text-[#7f1d1d]"
                  : "border border-white/40 hover:bg-white/10"
              }`}
              href={`/preview/${item.key}`}
              key={item.key}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}

import Link from "next/link";

import { BarHeight, PREVIEW_BAR_ID } from "@/components/preview/bar-height";
import {
  PREVIEW_SCOPE_LABELS,
  type PreviewScope,
} from "@/lib/preview-links-shared";

/**
 * Persistent on every preview page: what this is, what it is not, and when it
 * stops working. Sticky so it stays in view on a phone; the staff rail starts
 * below it.
 */
export function PreviewBanner({
  demonstrationNotice,
  expiresAt,
  organizationName,
  scope,
}: {
  demonstrationNotice: string | null;
  expiresAt: string;
  organizationName: string;
  scope: PreviewScope;
}) {
  const expires = new Date(expiresAt).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });

  return (
    <>
      <BarHeight initial={demonstrationNotice ? "70px" : "48px"} targetId={PREVIEW_BAR_ID} />
      <div
        className="sticky top-0 z-50 border-b border-[#5c1414] bg-[#7f1d1d] px-4 py-2.5 text-white shadow-md print:hidden"
        data-testid="preview-banner"
        id={PREVIEW_BAR_ID}
        role="status"
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-1 text-[13px] leading-snug">
          <p>
            <span className="font-bold tracking-wide">PLATFORM PREVIEW</span>
            {" · "}
            {PREVIEW_SCOPE_LABELS[scope]}
            {" · "}
            {organizationName}
            {" · "}
            <span className="font-semibold">Read-only</span>
            {" · "}
            Link expires {expires} UTC
          </p>
          <Link
            className="rounded-full border border-white/40 px-3 py-1 text-[12px] font-semibold hover:bg-white/10"
            href="/dashboard"
          >
            SAVE administrator dashboard
          </Link>
        </div>
        {demonstrationNotice ? (
          <p className="mx-auto mt-1 max-w-7xl text-[12px] text-white/90">
            {demonstrationNotice}
          </p>
        ) : null}
      </div>
    </>
  );
}

/** Marks one piece of content as demonstration-only, inline. */
export function DemoTag({ children = "Demonstration only" }: { children?: string }) {
  return (
    <span
      className="ml-2 inline-flex items-center rounded-full border border-[#7f1d1d]/30 bg-[#7f1d1d]/10 px-2 py-0.5 align-middle text-[11px] font-semibold uppercase tracking-wide text-[#7f1d1d]"
      data-demo-label=""
    >
      {children}
    </span>
  );
}

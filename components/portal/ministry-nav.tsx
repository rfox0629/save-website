import Link from "next/link";

import { ViewModeSwitcher } from "@/components/app/view-mode-switcher";
import { SignOutButton } from "@/components/auth/sign-out-button";
import type { ViewMode } from "@/lib/view-mode-shared";

function PortalNavLink({
  href,
  label,
  active = false,
}: {
  active?: boolean;
  href: string;
  label: string;
}) {
  return (
    <Link
      className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
        active
          ? "bg-[#1A4480] text-white"
          : "text-[#4F6357] hover:bg-[#EBE4D5] hover:text-[#1A4480]"
      }`}
      href={href}
    >
      {label}
    </Link>
  );
}

export type MinistryNavKey =
  | "documents"
  | "findings"
  | "inquiry"
  | "overview"
  | "vetting";

/**
 * A Platform Preview renders this same navigation with links that stay inside
 * the read-only preview, and without the account controls a preview viewer
 * does not have.
 */
export type MinistryNavPreview = {
  /** Further preview-only tabs, after the portal's own. */
  extra?: { active: boolean; href: string; label: string }[];
  hrefs: Record<MinistryNavKey, string>;
};

const PORTAL_HREFS: Record<MinistryNavKey, string> = {
  documents: "/portal/documents",
  findings: "/portal/findings",
  inquiry: "/portal/inquiry",
  overview: "/portal",
  vetting: "/portal/application",
};

export function MinistryNav({
  active,
  canPreview = false,
  currentViewMode = "admin",
  preview,
}: {
  /** null when a preview-only tab is the active one. */
  active: MinistryNavKey | null;
  canPreview?: boolean;
  currentViewMode?: ViewMode;
  preview?: MinistryNavPreview;
}) {
  const hrefs = preview?.hrefs ?? PORTAL_HREFS;

  return (
    <nav className="rounded-[28px] border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 shadow-[0_18px_40px_rgba(26,68,128,0.06)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <PortalNavLink
            active={active === "overview"}
            href={hrefs.overview}
            label="Overview"
          />
          <PortalNavLink
            active={active === "inquiry"}
            href={hrefs.inquiry}
            label="Inquiry"
          />
          <PortalNavLink
            active={active === "vetting"}
            href={hrefs.vetting}
            label="Complete Application"
          />
          <PortalNavLink
            active={active === "documents"}
            href={hrefs.documents}
            label="Documents"
          />
          <PortalNavLink
            active={active === "findings"}
            href={hrefs.findings}
            label="Findings"
          />
          {preview?.extra?.map((item) => (
            <PortalNavLink
              active={item.active}
              href={item.href}
              key={item.href}
              label={item.label}
            />
          ))}
        </div>

        {preview ? null : (
          <div className="flex flex-wrap items-center gap-3">
            <ViewModeSwitcher
              canPreview={canPreview}
              currentViewMode={currentViewMode}
            />
            <SignOutButton className="rounded-full border border-[#D8D1C3] px-4 py-2 text-sm font-semibold text-[#4F6357] transition hover:bg-[#EBE4D5] hover:text-[#1A4480]" />
          </div>
        )}
      </div>
    </nav>
  );
}

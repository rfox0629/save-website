import { Fraunces, Inter } from "next/font/google";
import type { ReactNode } from "react";

import { Btn, Callout } from "@/components/save/primitives";
import { AppShell, type NavGroup } from "@/components/save/shell";
import { getAuthenticators, getSignedInProfile } from "@/lib/staff-session";

/**
 * Authenticated SAVE staff shell — the approved design system (AppShell) wired
 * to the real session. One shell, staff persona; nav grows as each Phase B
 * stage lands so there are never dead links.
 */

const saveDisplay = Fraunces({
  axes: ["SOFT", "WONK", "opsz"],
  display: "swap",
  subsets: ["latin"],
  variable: "--font-save-display",
});

const saveSans = Inter({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-save-sans",
});

export type StaffNavKey = "queue" | "reassessments" | "security" | "staff";

function QueueIcon() {
  return (
    <svg aria-hidden="true" fill="none" viewBox="0 0 16 16">
      <rect x="2" y="3" width="12" height="2.4" rx="1" fill="currentColor" />
      <rect
        x="2"
        y="6.8"
        width="12"
        height="2.4"
        rx="1"
        fill="currentColor"
        opacity="0.7"
      />
      <rect
        x="2"
        y="10.6"
        width="8"
        height="2.4"
        rx="1"
        fill="currentColor"
        opacity="0.45"
      />
    </svg>
  );
}

function ReviewIcon() {
  return (
    <svg aria-hidden="true" fill="none" viewBox="0 0 16 16">
      <circle cx="8" cy="8" r="5.6" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M8 4.9V8l2.2 1.5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.6"
      />
    </svg>
  );
}

function PeopleIcon() {
  return (
    <svg aria-hidden="true" fill="none" viewBox="0 0 16 16">
      <circle cx="6" cy="5.2" fill="currentColor" r="2.4" />
      <path
        d="M1.6 13c.3-2.6 2-4.1 4.4-4.1s4.1 1.5 4.4 4.1H1.6Z"
        fill="currentColor"
      />
      <circle cx="11.6" cy="6" fill="currentColor" opacity="0.5" r="1.8" />
      <path
        d="M11.7 13h2.8c-.2-2-1.4-3.3-3.2-3.5.5.9.6 2.1.4 3.5Z"
        fill="currentColor"
        opacity="0.5"
      />
    </svg>
  );
}

function KeyIcon() {
  return (
    <svg aria-hidden="true" fill="none" viewBox="0 0 16 16">
      <circle cx="5.4" cy="8" r="2.9" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M8.4 8h5.8m-2.4 0v2.6"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.6"
      />
    </svg>
  );
}

function staffNavGroups(active: StaffNavKey, isAdmin: boolean): NavGroup[] {
  return [
    {
      label: "Assessments",
      items: [
        {
          active: active === "queue",
          href: "/dashboard",
          icon: <QueueIcon />,
          label: "Queue",
        },
        {
          active: active === "reassessments",
          href: "/dashboard/reassessments",
          icon: <ReviewIcon />,
          label: "Reassessments",
        },
      ],
    },
    {
      label: "Accounts",
      items: [
        ...(isAdmin
          ? [
              {
                active: active === "staff",
                href: "/admin/staff",
                icon: <PeopleIcon />,
                label: "Staff",
              },
            ]
          : []),
        {
          active: active === "security",
          href: "/dashboard/security",
          icon: <KeyIcon />,
          label: "Sign-in security",
        },
      ],
    },
  ];
}

/** The staff design language, for pages with and without the navigation. */
export function StaffRoot({ children }: { children: ReactNode }) {
  return (
    <div className={`${saveDisplay.variable} ${saveSans.variable} save-root`}>
      {children}
    </div>
  );
}

export async function StaffShell({
  active,
  children,
  topBar,
}: {
  active: StaffNavKey;
  children: ReactNode;
  topBar?: ReactNode;
}) {
  const signedIn = await getSignedInProfile();
  const role = signedIn?.profile?.role ?? null;

  const account = {
    // The name a colleague recognises, falling back to the email rather than to
    // something invented.
    name:
      signedIn?.profile?.display_name?.trim() ||
      signedIn?.user.email ||
      "SAVE Staff",
    role:
      role === "admin"
        ? "SAVE Admin"
        : role === "reviewer"
          ? "Reviewer"
          : "SAVE Staff",
  };

  return (
    <StaffRoot>
      <AppShell
        account={account}
        groups={staffNavGroups(active, role === "admin")}
        homeHref="/dashboard"
        persona="staff"
        topBar={topBar}
      >
        {active !== "security" &&
        signedIn &&
        getAuthenticators(signedIn.user).length === 1 ? (
          <Callout
            className="mb-6"
            title="Add a second authenticator"
            tone="brass"
          >
            <p>
              If you lose your only one, you cannot sign in until it is reset.
            </p>
            <Btn
              className="mt-2.5"
              href="/dashboard/security"
              size="sm"
              variant="secondary"
            >
              Add one on another device
            </Btn>
          </Callout>
        ) : null}
        {children}
      </AppShell>
    </StaffRoot>
  );
}

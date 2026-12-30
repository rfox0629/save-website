import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SignOutButton } from "@/components/auth/sign-out-button";
import { StaffRoot } from "@/components/dashboard/staff-shell";
import {
  AuthenticatorSetupForm,
  ConfidentialityForm,
  SignInCodeForm,
} from "@/components/dashboard/two-step";
import {
  Card,
  CardBody,
  CardFooter,
  PageTitle,
} from "@/components/save/primitives";
import { SaveWordmark } from "@/components/save/shell";
import { getPathForRole } from "@/lib/auth";
import { safeRedirectPath } from "@/lib/safe-redirect";
import {
  getSignedInProfile,
  isStaffRole,
  type StaffStep,
} from "@/lib/staff-session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Staff sign-in" };

const STEP: Record<StaffStep, { description: string; title: string }> = {
  acknowledge: {
    description:
      "Read and accept these rules before you see any assessment. SAVE keeps a record that you did.",
    title: "Confidentiality at SAVE",
  },
  enroll: {
    description:
      "SAVE staff sign in with a code from an authenticator app as well, so a stolen password opens nothing on its own. You need an app such as Google Authenticator, Microsoft Authenticator or 1Password on your phone.",
    title: "Set up two-step sign-in",
  },
  verify: {
    description:
      "Open your authenticator app and enter the code it shows for SAVE Standard.",
    title: "Enter your sign-in code",
  },
};

/**
 * Where a staff member finishes signing in. Every staff page sends them here
 * while a step is open, and this page sends them on once none is.
 */
export default async function StaffAccessPage({
  searchParams,
}: {
  searchParams?: { next?: string };
}) {
  const signedIn = await getSignedInProfile();

  if (!signedIn) {
    redirect("/login?redirectTo=%2Fstaff-access");
  }

  const { profile, staffStep, user } = signedIn;

  if (profile?.deactivated_at || !isStaffRole(profile?.role)) {
    redirect(
      profile?.deactivated_at
        ? "/access-pending"
        : getPathForRole(profile?.role),
    );
  }

  const asked = safeRedirectPath(searchParams?.next, "/dashboard");
  const next = asked.startsWith("/staff-access") ? "/dashboard" : asked;

  if (!staffStep) {
    redirect(next);
  }

  const step = STEP[staffStep];

  return (
    <StaffRoot>
      <main
        className="flex min-h-screen items-center justify-center bg-paper-100 px-5 py-12"
        data-staff-step={staffStep}
      >
        <div className="w-full max-w-lg">
          <SaveWordmark className="mb-7" sublabel="SAVE Staff" />
          <PageTitle description={step.description}>{step.title}</PageTitle>
          <Card className="mt-6">
            <CardBody>
              {staffStep === "enroll" ? (
                <AuthenticatorSetupForm defaultName="My phone" next={next} />
              ) : staffStep === "verify" ? (
                <SignInCodeForm next={next} />
              ) : (
                <ConfidentialityForm
                  needsName={!profile?.display_name?.trim()}
                  next={next}
                />
              )}
            </CardBody>
            <CardFooter>
              <p className="text-caption text-ink-500">
                Signed in as {user.email}.
                {staffStep === "verify"
                  ? " Lost your authenticator? Ask a SAVE administrator: they confirm who you are by phone before they reset it."
                  : null}
              </p>
              <SignOutButton className="text-caption font-semibold text-ink-600 underline underline-offset-4 hover:text-ink-800" />
            </CardFooter>
          </Card>
        </div>
      </main>
    </StaffRoot>
  );
}

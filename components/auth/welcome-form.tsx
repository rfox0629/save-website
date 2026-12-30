"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { createClient } from "@/lib/supabase/client";

type Invitation = { accessToken: string; email: string; refreshToken: string };

const EXPIRED_MESSAGE =
  "This invitation has expired. Use “Forgot password” on the sign-in page to get a new link.";

/**
 * Finishes an invitation. The auth service puts the new session after the "#"
 * of this page's address, where only the browser can read it. It is taken out
 * of the address bar at once, and the person is signed in only when they save
 * a password, on a form that says whose account it is.
 */
export function WelcomeForm() {
  const [supabase] = useState(() => createClient());
  const [invitation, setInvitation] = useState<Invitation | "none" | null>(
    null,
  );
  const hasRead = useRef(false);

  useEffect(() => {
    if (hasRead.current) {
      return;
    }
    hasRead.current = true;

    const session = new URLSearchParams(window.location.hash.slice(1));
    const accessToken = session.get("access_token");
    const refreshToken = session.get("refresh_token");
    window.history.replaceState(null, "", window.location.pathname);

    if (!accessToken || !refreshToken || session.get("type") !== "invite") {
      setInvitation("none");
      return;
    }

    void supabase.auth.getUser(accessToken).then(({ data }) => {
      setInvitation(
        data.user?.email
          ? { accessToken, email: data.user.email, refreshToken }
          : "none",
      );
    });
  }, [supabase]);

  if (!invitation) {
    return (
      <p className="mt-4 text-sm leading-7 text-[#4C5E52]" role="status">
        Opening your invitation…
      </p>
    );
  }

  if (invitation === "none") {
    return (
      <>
        <p className="mt-4 text-sm leading-7 text-[#4C5E52]">
          This invitation link has expired or was already used. Enter the
          address it was sent to and we will email you a new link to choose your
          password.
        </p>
        <Link
          className="mt-6 inline-block rounded-2xl bg-[#1A4480] px-5 py-3 text-sm font-semibold text-white no-underline transition hover:bg-[#2A5FA0]"
          href="/forgot-password"
        >
          Get a new link
        </Link>
      </>
    );
  }

  return (
    <>
      <p className="mt-2 text-sm leading-7 text-[#4C5E52]">
        Choose a password for{" "}
        <span className="font-semibold text-[#1A4480]">{invitation.email}</span>
        . If that is not your address, close this page.
      </p>
      <ResetPasswordForm
        beforeSave={async () => {
          const { error } = await supabase.auth.setSession({
            access_token: invitation.accessToken,
            refresh_token: invitation.refreshToken,
          });

          return error ? EXPIRED_MESSAGE : null;
        }}
        submitLabel="Save password and continue"
      />
    </>
  );
}

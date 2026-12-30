import Link from "next/link";
import { redirect } from "next/navigation";

import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { SaveBrand } from "@/components/Nav";
import {
  getAuthenticators,
  getStaffAccessPath,
  hasPassedTwoStep,
} from "@/lib/staff-session";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Where a password reset link lands, after `/auth/confirm` has signed the
 * person in on this browser. Without that session there is nothing to reset.
 * Someone with an authenticator gives a code first: an email alone never
 * changes a staff password, and the auth service refuses it too.
 */
export default async function ResetPasswordPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (
    user &&
    getAuthenticators(user).length > 0 &&
    !(await hasPassedTwoStep(supabase))
  ) {
    redirect(getStaffAccessPath("/reset-password"));
  }

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-6 py-8 md:px-[52px]">
      <header className="mx-auto flex max-w-6xl items-center py-4">
        <Link className="no-underline" href="/">
          <SaveBrand />
        </Link>
      </header>

      <section className="mx-auto mt-10 max-w-[460px] rounded-[32px] border border-[#D8D1C3] bg-white p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)] md:p-10">
        <h1
          className="text-4xl text-[#1A4480]"
          style={{ fontFamily: "var(--font-auth-serif)" }}
        >
          Set a new password
        </h1>

        {user ? (
          <ResetPasswordForm />
        ) : (
          <>
            <p className="mt-4 text-sm leading-7 text-[#4C5E52]">
              This reset link is invalid or has expired, or it was opened in a
              different browser from the one that requested it.
            </p>
            <Link
              className="mt-6 inline-block rounded-2xl bg-[#1A4480] px-5 py-3 text-sm font-semibold text-white no-underline transition hover:bg-[#2A5FA0]"
              href="/forgot-password"
            >
              Request a new link
            </Link>
          </>
        )}
      </section>
    </main>
  );
}

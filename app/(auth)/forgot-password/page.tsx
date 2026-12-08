"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";

import { requestPasswordReset } from "@/app/actions/auth";
import { SaveBrand } from "@/components/Nav";

const schema = z.object({
  email: z.string().email("Enter a valid email address."),
});

type Values = z.infer<typeof schema>;

/** Account recovery: emails a link that opens the page to set a new password. */
export default function ForgotPasswordPage() {
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [isPending, startTransition] = useTransition();
  const form = useForm<Values>({
    defaultValues: { email: "" },
    resolver: zodResolver(schema),
  });

  const onSubmit = form.handleSubmit((values) => {
    setError(null);

    startTransition(async () => {
      const result = await requestPasswordReset(values);

      if (result?.error) {
        setError(result.error);
        return;
      }

      setSent(true);
    });
  });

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
          Reset your password
        </h1>
        <p className="mt-2 text-sm leading-7 text-[#7088A5]">
          Enter the email you sign in with. We&apos;ll send a link to set a new
          password.
        </p>

        {sent ? (
          <div
            className="mt-8 rounded-2xl border border-[#C9BA98] bg-[#F4EFE4] px-4 py-3 text-sm leading-6 text-[#1A4480]"
            role="status"
          >
            If an account uses that email, a reset link is on its way. Open it
            in this same browser: for your security, the link works only where
            it was requested.
          </div>
        ) : (
          <form className="mt-8 space-y-5" onSubmit={onSubmit}>
            <div className="space-y-2">
              <label
                className="text-sm font-medium text-[#1A4480]"
                htmlFor="email"
              >
                Email
              </label>
              <input
                autoComplete="email"
                className="w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480] outline-none transition placeholder:text-[#7088A5] focus:border-[#1A4480] focus:ring-2 focus:ring-[#1A4480]/10"
                id="email"
                placeholder="name@organization.org"
                type="email"
                {...form.register("email")}
              />
              {form.formState.errors.email?.message ? (
                <p className="text-sm text-[#9B2C2C]">
                  {form.formState.errors.email.message}
                </p>
              ) : null}
            </div>

            {error ? <p className="text-sm text-[#9B2C2C]">{error}</p> : null}

            <button
              className="w-full rounded-2xl bg-[#1A4480] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#2A5FA0] disabled:cursor-not-allowed disabled:opacity-70"
              disabled={isPending}
              type="submit"
            >
              {isPending ? "Sending..." : "Email me a reset link"}
            </button>
          </form>
        )}

        <p className="mt-8 text-sm text-[#7088A5]">
          Remembered it?{" "}
          <Link
            className="font-semibold text-[#1A4480] underline-offset-4 hover:underline"
            href="/login"
          >
            Back to sign in
          </Link>
        </p>
      </section>
    </main>
  );
}

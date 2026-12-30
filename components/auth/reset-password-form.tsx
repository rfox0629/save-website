"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff } from "lucide-react";

import { updatePassword } from "@/app/actions/auth";

const schema = z
  .object({
    confirmPassword: z.string().min(1, "Confirm your new password."),
    password: z.string().min(8, "Password must be at least 8 characters."),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: "The passwords do not match.",
    path: ["confirmPassword"],
  });

type Values = z.infer<typeof schema>;

const inputClass =
  "w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 pr-14 text-[#1A4480] outline-none transition placeholder:text-[#7088A5] focus:border-[#1A4480] focus:ring-2 focus:ring-[#1A4480]/10";

/** The new-password form, for a person signed in by a reset link or invited. */
export function ResetPasswordForm({
  beforeSave,
  submitLabel = "Save new password",
}: {
  /** What has to happen first. Resolves to an error to show, or null. */
  beforeSave?: () => Promise<string | null>;
  submitLabel?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [isPending, startTransition] = useTransition();
  const form = useForm<Values>({
    defaultValues: { confirmPassword: "", password: "" },
    resolver: zodResolver(schema),
  });

  const onSubmit = form.handleSubmit((values) => {
    setError(null);

    startTransition(async () => {
      const problem = beforeSave ? await beforeSave() : null;

      if (problem) {
        setError(problem);
        return;
      }

      // On success the action redirects to the person's own home.
      const result = await updatePassword(values);

      if (result?.error) {
        setError(result.error);
      }
    });
  });

  return (
    <form className="mt-8 space-y-5" onSubmit={onSubmit}>
      <div className="space-y-2">
        <label
          className="text-sm font-medium text-[#1A4480]"
          htmlFor="new-password"
        >
          New password
        </label>
        <div className="relative">
          <input
            autoComplete="new-password"
            className={inputClass}
            id="new-password"
            placeholder="At least 8 characters"
            type={showPassword ? "text" : "password"}
            {...form.register("password")}
          />
          <button
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
            className="absolute inset-y-0 right-0 inline-flex items-center justify-center rounded-r-2xl px-4 text-[#7088A5] transition hover:text-[#1A4480] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A4480]/20"
            onClick={() => setShowPassword((current) => !current)}
            type="button"
          >
            {showPassword ? (
              <EyeOff aria-hidden="true" className="h-5 w-5" />
            ) : (
              <Eye aria-hidden="true" className="h-5 w-5" />
            )}
          </button>
        </div>
        {form.formState.errors.password?.message ? (
          <p className="text-sm text-[#9B2C2C]">
            {form.formState.errors.password.message}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <label
          className="text-sm font-medium text-[#1A4480]"
          htmlFor="confirm-password"
        >
          Confirm new password
        </label>
        <input
          autoComplete="new-password"
          className={inputClass}
          id="confirm-password"
          type={showPassword ? "text" : "password"}
          {...form.register("confirmPassword")}
        />
        {form.formState.errors.confirmPassword?.message ? (
          <p className="text-sm text-[#9B2C2C]">
            {form.formState.errors.confirmPassword.message}
          </p>
        ) : null}
      </div>

      {error ? <p className="text-sm text-[#9B2C2C]">{error}</p> : null}

      <button
        className="w-full rounded-2xl bg-[#1A4480] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#2A5FA0] disabled:cursor-not-allowed disabled:opacity-70"
        disabled={isPending}
        type="submit"
      >
        {isPending ? "Saving..." : submitLabel}
      </button>
    </form>
  );
}

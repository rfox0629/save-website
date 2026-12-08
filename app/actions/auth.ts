"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getPathForRole } from "@/lib/auth";
import {
  EMAIL_IN_USE_MESSAGE,
  provisionMinistry,
  REGISTRATION_FAILED_MESSAGE,
} from "@/lib/registration";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/supabase/types";

const loginSchema = z.object({
  email: z.string().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
  redirectTo: z.string().optional(),
});

const magicLinkSchema = z.object({
  email: z.string().email("Enter a valid email address."),
  redirectTo: z.string().optional(),
});

const registerSchema = z.object({
  email: z.string().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
  organizationLegalName: z
    .string()
    .min(2, "Organization legal name is required."),
  ein: z
    .string()
    .min(1, "EIN is required.")
    .regex(/^\d{2}-?\d{7}$/, "Enter a valid EIN."),
});

type AuthActionResult = {
  error?: string;
};

const EMAIL_RATE_LIMIT_MESSAGE =
  "Too many email requests. Please wait a few minutes and try again.";
const INVALID_CREDENTIALS_MESSAGE =
  "We couldn't sign you in with those credentials. Please check your email and password and try again.";
const INVALID_MAGIC_LINK_MESSAGE =
  "This sign-in link is invalid or has expired. Please request a new one.";
const PASSWORD_TOO_SHORT_MESSAGE = "Password must be at least 8 characters.";
const GENERIC_AUTH_FAILURE_MESSAGE =
  "We couldn't complete that sign-in request. Please try again.";

async function getRoleRedirect(userId: string) {
  const supabase = createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();

  return getPathForRole((profile as Pick<Profile, "role"> | null)?.role);
}

function getBaseUrl() {
  const headerList = headers();
  const origin = headerList.get("origin");

  if (origin) {
    return origin;
  }

  const protocol = headerList.get("x-forwarded-proto") ?? "http";
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host");

  if (host) {
    return `${protocol}://${host}`;
  }

  return "http://localhost:3000";
}

function normalizeAuthErrorMessage(message: string) {
  const normalized = message.trim().toLowerCase();

  if (
    normalized.includes("email rate limit exceeded") ||
    (normalized.includes("rate limit") && normalized.includes("email")) ||
    normalized.includes("security purposes, you can only request this after")
  ) {
    return EMAIL_RATE_LIMIT_MESSAGE;
  }

  if (
    normalized.includes("invalid login credentials") ||
    normalized.includes("invalid credentials")
  ) {
    return INVALID_CREDENTIALS_MESSAGE;
  }

  if (
    normalized.includes("user already registered") ||
    normalized.includes("already registered") ||
    normalized.includes("already exists")
  ) {
    return EMAIL_IN_USE_MESSAGE;
  }

  if (
    normalized.includes("otp expired") ||
    normalized.includes("expired") ||
    normalized.includes("invalid or expired") ||
    normalized.includes("token has expired") ||
    normalized.includes("token is invalid")
  ) {
    return INVALID_MAGIC_LINK_MESSAGE;
  }

  if (
    normalized.includes("password should be at least") ||
    normalized.includes("password must be at least")
  ) {
    return PASSWORD_TOO_SHORT_MESSAGE;
  }

  if (
    normalized.includes("auth") ||
    normalized.includes("signup") ||
    normalized.includes("sign up") ||
    normalized.includes("sign in") ||
    normalized.includes("otp") ||
    normalized.includes("magic link") ||
    normalized.includes("email")
  ) {
    return GENERIC_AUTH_FAILURE_MESSAGE;
  }

  return message;
}

export async function login(values: {
  email: string;
  password: string;
  redirectTo?: string;
}): Promise<AuthActionResult> {
  const parsed = loginSchema.safeParse(values);

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message };
  }

  const supabase = createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    return { error: normalizeAuthErrorMessage(error.message) };
  }

  const userId = data.user?.id;
  const destination =
    safeRedirectPath(parsed.data.redirectTo) ??
    (userId ? await getRoleRedirect(userId) : "/portal");

  redirect(destination);
}

export async function sendMagicLink(values: {
  email: string;
  redirectTo?: string;
}): Promise<AuthActionResult> {
  const parsed = magicLinkSchema.safeParse(values);

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message };
  }

  const supabase = createClient();
  const nextPath = safeRedirectPath(parsed.data.redirectTo, "/auth/confirm");
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data.email,
    options: {
      emailRedirectTo: `${getBaseUrl()}/auth/confirm?next=${encodeURIComponent(
        nextPath,
      )}`,
    },
  });

  if (error) {
    return { error: normalizeAuthErrorMessage(error.message) };
  }

  return {};
}

const passwordResetSchema = z.object({
  email: z.string().email("Enter a valid email address."),
});

const newPasswordSchema = z
  .object({
    confirmPassword: z.string().min(1, "Confirm your new password."),
    password: z.string().min(8, PASSWORD_TOO_SHORT_MESSAGE),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: "The passwords do not match.",
    path: ["confirmPassword"],
  });

/**
 * Emails a password reset link. The answer is the same whether or not an
 * account uses the address, so the form cannot be used to find out who has
 * one. The link signs the person in on this browser (the same secure exchange
 * as a magic link) and opens the page that sets a new password.
 */
export async function requestPasswordReset(values: {
  email: string;
}): Promise<AuthActionResult> {
  const parsed = passwordResetSchema.safeParse(values);

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message };
  }

  const supabase = createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(
    parsed.data.email,
    {
      redirectTo: `${getBaseUrl()}/auth/confirm?next=${encodeURIComponent(
        "/reset-password",
      )}`,
    },
  );

  if (error) {
    const message = normalizeAuthErrorMessage(error.message);

    // Only a rate limit is worth telling: anything else would reveal nothing
    // useful to the person and might reveal whether the account exists.
    if (message === EMAIL_RATE_LIMIT_MESSAGE) {
      return { error: message };
    }
  }

  return {};
}

/**
 * Sets a new password for the person signed in by a reset link, then sends
 * them to their own home.
 */
export async function updatePassword(values: {
  confirmPassword: string;
  password: string;
}): Promise<AuthActionResult> {
  const parsed = newPasswordSchema.safeParse(values);

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message };
  }

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      error:
        "This reset link is invalid or has expired. Please request a new one.",
    };
  }

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (error) {
    return { error: normalizeAuthErrorMessage(error.message) };
  }

  redirect(await getRoleRedirect(user.id));
}

export async function register(values: {
  email: string;
  password: string;
  organizationLegalName: string;
  ein: string;
}): Promise<AuthActionResult> {
  const parsed = registerSchema.safeParse(values);

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message };
  }

  const supabase = createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    return { error: normalizeAuthErrorMessage(error.message) };
  }

  if (!data.user) {
    return { error: REGISTRATION_FAILED_MESSAGE };
  }

  const normalizedEin = parsed.data.ein.replace(/\D/g, "");
  const formattedEin = `${normalizedEin.slice(0, 2)}-${normalizedEin.slice(2)}`;
  const provisioned = await provisionMinistry({
    admin: createAdminClient(),
    ein: formattedEin,
    isNewUser: (data.user.identities?.length ?? 0) > 0,
    legalName: parsed.data.organizationLegalName,
    userId: data.user.id,
  });

  if (!provisioned.ok) {
    if (data.session) {
      // Sign-up signed this browser in as a user that no longer exists.
      await supabase.auth.signOut();
    }

    return { error: provisioned.error };
  }

  if (data.session) {
    redirect("/portal?welcome=1");
  }

  const { error: signInError } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (!signInError) {
    redirect("/portal?welcome=1");
  }

  redirect("/login?message=check-email&redirectTo=%2Fportal");
}

export async function logout() {
  const supabase = createClient();
  await supabase.auth.signOut();

  redirect("/login");
}

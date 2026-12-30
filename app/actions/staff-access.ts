"use server";

import type { AuthError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";

import { toActorIdentity, type ActorIdentity } from "@/lib/attribution";
import { CONFIDENTIALITY_VERSION } from "@/lib/confidentiality";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { assertDisplayName } from "@/lib/staff-profile-shared";
import {
  getAuthenticators,
  getSignedInProfile,
  getStaffAccessPath,
  isStaffRole,
  isTwoStepRequired,
  STAFF_STEP_MESSAGE,
} from "@/lib/staff-session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * A staff member's own two-step sign-in, and their acceptance of the
 * confidentiality rules.
 *
 * These are the only staff actions that run before a person is fully signed
 * in, so each one checks who is calling. The auth service keeps the rest: once
 * someone has an authenticator, a session that has not given a code can
 * neither add nor remove one, nor change the password.
 */

type Failure = { error: string };

export type AuthenticatorSetup = {
  factorId: string;
  qrCode: string;
  secret: string;
};

const SECURITY_PATH = "/dashboard/security";

async function requireStaffMember() {
  const signedIn = await getSignedInProfile();

  if (!signedIn) {
    redirect("/login");
  }

  const { profile, user } = signedIn;

  if (!profile || !isStaffRole(profile.role) || profile.deactivated_at) {
    redirect("/access-pending");
  }

  return { ...signedIn, actor: toActorIdentity(user, profile), profile };
}

function toMessage(error: AuthError) {
  switch (error.code) {
    case "mfa_verification_failed":
      return "That code is not right. Enter the newest code in the app, and check that your phone sets its clock automatically.";
    case "mfa_factor_name_conflict":
      return "You already have an authenticator with that name. Choose another name.";
    case "insufficient_aal":
      return STAFF_STEP_MESSAGE.verify;
    case "over_request_rate_limit":
      return "Too many attempts. Wait a few minutes, then try again.";
    default:
      console.error("Two-step sign-in failed", error);
      return "That did not work. Please try again.";
  }
}

/** The six digits, or null. Apps show them with a space in the middle. */
function readCode(value: unknown) {
  const code = typeof value === "string" ? value.replace(/\s/g, "") : "";

  return /^\d{6}$/.test(code) ? code : null;
}

const CODE_NEEDED: Failure = {
  error: "Enter the 6-digit code from your authenticator app.",
};

async function record(
  action:
    | "staff_confidentiality_acknowledged"
    | "staff_mfa_enrolled"
    | "staff_mfa_removed",
  actor: ActorIdentity,
  displayName: string | null = null,
) {
  const { error } = await createAdminClient().rpc("staff_record_own_security", {
    p_action: action,
    p_actor: actor,
    p_display_name: displayName,
    p_version: CONFIDENTIALITY_VERSION,
  });

  if (error) {
    console.error("A staff account event could not be recorded", error);
  }

  return !error;
}

/** Begins adding an authenticator. It counts once `confirmAuthenticator` has seen a code from it. */
export async function startAuthenticator(values: {
  name: string;
}): Promise<AuthenticatorSetup | Failure> {
  const { user } = await requireStaffMember();
  const name = typeof values.name === "string" ? values.name.trim() : "";

  if (!name || name.length > 40) {
    return { error: "Name this authenticator, in 40 characters or fewer." };
  }

  const supabase = createClient();

  // Set-ups that were begun and never finished.
  for (const factor of user.factors ?? []) {
    if (factor.status === "unverified") {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: name,
    issuer: "SAVE Standard",
  });

  if (error) {
    return { error: toMessage(error) };
  }

  return {
    factorId: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
  };
}

export async function confirmAuthenticator(values: {
  code: string;
  factorId: string;
  next: string | null;
}): Promise<Failure> {
  const { actor, user } = await requireStaffMember();
  const code = readCode(values.code);
  const factor = user.factors?.find(
    (item) => item.id === values.factorId && item.status === "unverified",
  );

  if (!factor) {
    return { error: "Start again: this set-up is no longer open." };
  }

  if (!code) {
    return CODE_NEEDED;
  }

  const { error } = await createClient().auth.mfa.challengeAndVerify({
    code,
    factorId: factor.id,
  });

  if (error) {
    return { error: toMessage(error) };
  }

  if (!(await record("staff_mfa_enrolled", actor))) {
    return {
      error:
        "Your authenticator works, but SAVE could not write it in the history. Tell an administrator, then reload the page to continue.",
    };
  }

  redirect(safeRedirectPath(values.next, "/dashboard"));
}

/** One code for each sign-in, from any of the person's authenticators. */
export async function verifyCode(values: {
  code: string;
  next: string | null;
}): Promise<Failure> {
  const { user } = await requireStaffMember();
  const code = readCode(values.code);

  if (!code) {
    return CODE_NEEDED;
  }

  const supabase = createClient();
  let failure: Failure = { error: STAFF_STEP_MESSAGE.enroll };
  let passed = false;

  for (const factor of getAuthenticators(user)) {
    const { error } = await supabase.auth.mfa.challengeAndVerify({
      code,
      factorId: factor.id,
    });

    if (!error) {
      passed = true;
      break;
    }

    failure = { error: toMessage(error) };
  }

  if (!passed) {
    return failure;
  }

  redirect(safeRedirectPath(values.next, "/dashboard"));
}

export async function acknowledgeConfidentiality(values: {
  accepted: boolean;
  displayName: string | null;
  next: string | null;
}): Promise<Failure> {
  const { actor, profile, staffStep } = await requireStaffMember();

  if (staffStep !== "acknowledge") {
    redirect(getStaffAccessPath(values.next));
  }

  if (values.accepted !== true) {
    return { error: "Tick the box to accept these rules." };
  }

  let displayName: string | null = null;

  // Their name goes on everything they do from here on.
  if (!profile.display_name?.trim()) {
    try {
      displayName = assertDisplayName(values.displayName);
    } catch {
      return { error: "Enter your name, in 120 characters or fewer." };
    }
  }

  if (
    !(await record("staff_confidentiality_acknowledged", actor, displayName))
  ) {
    return { error: "This could not be saved. Please try again." };
  }

  redirect(safeRedirectPath(values.next, "/dashboard"));
}

export async function removeAuthenticator(values: {
  factorId: string;
}): Promise<Failure> {
  const { actor, staffStep, user } = await requireStaffMember();

  if (staffStep) {
    redirect(getStaffAccessPath(SECURITY_PATH));
  }

  const authenticators = getAuthenticators(user);

  if (!authenticators.some((factor) => factor.id === values.factorId)) {
    return { error: "That authenticator is no longer on your account." };
  }

  if (authenticators.length < 2 && isTwoStepRequired()) {
    return { error: "Add another authenticator before you remove this one." };
  }

  const { error } = await createClient().auth.mfa.unenroll({
    factorId: values.factorId,
  });

  if (error) {
    return { error: toMessage(error) };
  }

  if (!(await record("staff_mfa_removed", actor))) {
    return {
      error:
        "The authenticator was removed, but SAVE could not write it in the history. Tell an administrator.",
    };
  }

  redirect(SECURITY_PATH);
}

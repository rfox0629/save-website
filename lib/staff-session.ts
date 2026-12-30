import "server-only";

import type { Factor, User } from "@supabase/supabase-js";
import { headers } from "next/headers";

import { CONFIDENTIALITY_VERSION } from "@/lib/confidentiality";
import { REQUEST_PATH_HEADER } from "@/lib/request-path";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/supabase/types";

/**
 * Whether every staff member must have an authenticator. Before launch it is
 * their choice; STAFF_TWO_STEP_SIGN_IN=required makes it mandatory, and has to
 * be set before public launch (USA-378). Once the setting is there, anything
 * but exactly "optional" counts as required, so a typing mistake never turns
 * it off. Read on the server at each request, never by the browser.
 *
 * Optional covers the set-up alone. Whoever has an authenticator gives a code
 * from it at every sign-in, and the database's own rule for staff sessions
 * (`app_private.current_profile_role`) asks for the code either way.
 */
export function isTwoStepRequired() {
  const setting = process.env.STAFF_TWO_STEP_SIGN_IN;

  return Boolean(setting) && setting !== "optional";
}

/**
 * What a staff member still has to do before SAVE opens to them:
 *
 *  - "enroll": set up an authenticator app, while that is required;
 *  - "verify": give a code from it, once for each sign-in, if they have one;
 *  - "acknowledge": accept the current confidentiality rules.
 *
 * Every staff page and every staff action goes through the guards in
 * lib/review.ts, which ask this. Ministries and donors are never asked.
 */
export type StaffStep = "acknowledge" | "enroll" | "verify";

export const STAFF_STEP_MESSAGE: Record<StaffStep, string> = {
  acknowledge:
    "Accept SAVE's confidentiality rules first. Reload the page to continue.",
  enroll: "Set up two-step sign-in first. Reload the page to continue.",
  verify: "Enter your sign-in code first. Reload the page to continue.",
};

export function isStaffRole(role: Profile["role"] | null | undefined) {
  return role === "admin" || role === "reviewer";
}

/** The authenticators a person has finished setting up. */
export function getAuthenticators(user: Pick<User, "factors">): Factor[] {
  return (user.factors ?? []).filter((factor) => factor.status === "verified");
}

/**
 * Whether this session has passed two-step sign-in. The level is read from the
 * session's own token, so call it only after `getUser()` has had the auth
 * service confirm that token.
 */
export async function hasPassedTwoStep(
  supabase: ReturnType<typeof createClient>,
) {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  return data?.currentLevel === "aal2";
}

async function getStaffStep(
  supabase: ReturnType<typeof createClient>,
  user: User,
  profile: Profile | null,
): Promise<StaffStep | null> {
  if (!isStaffRole(profile?.role)) {
    return null;
  }

  if (getAuthenticators(user).length === 0) {
    if (isTwoStepRequired()) {
      return "enroll";
    }
  } else if (!(await hasPassedTwoStep(supabase))) {
    return "verify";
  }

  return profile?.confidentiality_version === CONFIDENTIALITY_VERSION
    ? null
    : "acknowledge";
}

/** The signed-in person, or null. */
export async function getSignedInProfile() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return null;
  }

  const { data } = await supabase
    .from("profiles")
    .select(
      "id, role, organization_id, deactivated_at, display_name, confidentiality_version",
    )
    .eq("id", user.id)
    .maybeSingle();
  const profile = (data as Profile | null) ?? null;

  return {
    profile,
    staffStep: await getStaffStep(supabase, user, profile),
    user,
  };
}

/** Where a staff member takes the next step, and then goes on from. */
export function getStaffAccessPath(next?: string | null) {
  const path = safeRedirectPath(next ?? headers().get(REQUEST_PATH_HEADER));

  return path
    ? `/staff-access?next=${encodeURIComponent(path)}`
    : "/staff-access";
}

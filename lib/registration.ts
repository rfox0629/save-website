import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/types";

/**
 * The records a new ministry account needs once Supabase Auth has created the
 * user: an organisation, the user's ministry profile, and the application the
 * portal tracks.
 *
 * Registration used to write these one by one and stop at the first failure,
 * so a refused write (a duplicate EIN, say) left an auth user with no
 * profile, or an organisation with no one in it, and showed the ministry the
 * database's own error. Now either all three exist or none of them does, and
 * the ministry sees a plain message.
 */

export const EMAIL_IN_USE_MESSAGE =
  "An account already exists for this email. Try signing in instead.";

/**
 * One message for every failure after the account is created, whatever the
 * cause, so the page never says whether an organisation is already known to
 * SAVE.
 */
export const REGISTRATION_FAILED_MESSAGE =
  "We couldn't finish creating your account, and nothing was saved. Please check your details and try again. If your ministry may already have a SAVE account, sign in or contact SAVE.";

type AdminClient = SupabaseClient<Database>;

export type ProvisionResult =
  | { ok: true; organizationId: string }
  | { error: string; ok: false; reason: "email_in_use" | "failed" };

type DatabaseError = { code?: string; message?: string } | null;

function failed(): ProvisionResult {
  return { error: REGISTRATION_FAILED_MESSAGE, ok: false, reason: "failed" };
}

function logFailure(step: string, error: DatabaseError) {
  // The code only: the message can echo submitted values.
  console.error("Ministry registration failed", {
    code: error?.code ?? "unknown",
    step,
  });
}

/**
 * Undo what this registration created. The auth user is removed only when it
 * had no profile before this attempt (checked first), so an existing account
 * is never touched; removing it also removes the profile created here.
 */
async function rollBack(
  admin: AdminClient,
  created: { organizationId?: string; userId: string },
) {
  if (created.organizationId) {
    const { error } = await admin
      .from("organizations")
      .delete()
      .eq("id", created.organizationId);

    if (error) {
      logFailure("rollback_organization", error);
    }
  }

  const { error } = await admin.auth.admin.deleteUser(created.userId);

  if (error) {
    logFailure("rollback_user", { code: error.code, message: error.message });
  }
}

export async function provisionMinistry({
  admin,
  ein,
  isNewUser,
  legalName,
  userId,
}: {
  admin: AdminClient;
  ein: string;
  /**
   * False when sign-up answered for an address that already has an account
   * (Supabase returns that user with no identities rather than an error).
   */
  isNewUser: boolean;
  legalName: string;
  userId: string;
}): Promise<ProvisionResult> {
  if (!isNewUser) {
    return { error: EMAIL_IN_USE_MESSAGE, ok: false, reason: "email_in_use" };
  }

  const { data: existingProfile, error: profileLookupError } = await admin
    .from("profiles")
    .select("id")
    .eq("id", userId)
    .maybeSingle();

  if (profileLookupError) {
    // Without knowing whether the account is in use, change nothing.
    logFailure("profile_lookup", profileLookupError);
    return failed();
  }

  if (existingProfile) {
    return { error: EMAIL_IN_USE_MESSAGE, ok: false, reason: "email_in_use" };
  }

  const { data: organization, error: organizationError } = await admin
    .from("organizations")
    .insert({
      ein,
      legal_name: legalName,
      status: "inquiry_submitted",
    })
    .select("id")
    .single();

  if (organizationError || !organization) {
    logFailure("organization", organizationError);
    await rollBack(admin, { userId });
    return failed();
  }

  const created = { organizationId: organization.id, userId };

  const { error: profileError } = await admin.from("profiles").insert({
    id: userId,
    organization_id: organization.id,
    role: "ministry",
  });

  if (profileError) {
    logFailure("profile", profileError);
    await rollBack(admin, created);
    return failed();
  }

  const { error: applicationError } = await admin.from("applications").insert({
    organization_id: organization.id,
    status: "inquiry_submitted",
  });

  if (applicationError) {
    logFailure("application", applicationError);
    await rollBack(admin, created);
    return failed();
  }

  return { ok: true, organizationId: organization.id };
}

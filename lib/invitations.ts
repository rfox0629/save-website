import "server-only";

import type { AuthError } from "@supabase/supabase-js";

import { getInvitationUrl } from "@/lib/base-url";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { Profile } from "@/lib/supabase/types";

type AdminClient = ReturnType<typeof createAdminClient>;
type ExistingProfile = Pick<Profile, "deactivated_at" | "role">;

function toInvitationError(error: AuthError | null) {
  switch (error?.code) {
    case "email_exists":
      return new Error(
        "That address already has a SAVE account, so it cannot be invited again.",
      );
    case "over_email_send_rate_limit":
      return new Error(
        "SAVE has sent as many emails as it can this hour. Try again later.",
      );
    case "email_address_not_authorized":
      return new Error(
        "SAVE cannot email that address yet: an email service (SMTP) has to be set up in Supabase first.",
      );
    case "email_address_invalid":
      return new Error("That email address cannot be used.");
    default:
      console.error("An invitation could not be sent", error);
      return new Error("The invitation could not be sent. Try again.");
  }
}

/**
 * Emails an invitation, and says whose account it opens.
 *
 * The account always starts without a password: the person invited chooses it
 * from the link. An address with a SAVE account keeps the role it has, and is
 * sent another invitation only if `mayResend` says that account came from an
 * earlier one.
 */
export async function sendInvitation(
  admin: AdminClient,
  {
    email,
    mayResend,
    metadata,
  }: {
    email: string;
    mayResend: (profile: ExistingProfile) => boolean;
    metadata: Record<string, string>;
  },
): Promise<{ resent: boolean; userId: string }> {
  // Sends nothing. It gives the account behind an address nobody has
  // confirmed, and refuses one somebody has.
  const { data: found, error: lookupError } =
    await admin.auth.admin.generateLink({ email, type: "invite" });

  if (lookupError || !found.user) {
    throw toInvitationError(lookupError);
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("deactivated_at, role")
    .eq("id", found.user.id)
    .maybeSingle();

  if (profileError) {
    console.error("An invited address could not be looked up", profileError);
    throw toInvitationError(null);
  }

  if (profile && !mayResend(profile)) {
    throw new Error(
      "That address already has a SAVE account, so it cannot be invited again.",
    );
  }

  if (!profile) {
    // Not an account SAVE knows: the invitation makes a new one.
    const { error } = await admin.auth.admin.deleteUser(found.user.id);

    if (error) {
      throw toInvitationError(error);
    }
  }

  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    data: metadata,
    redirectTo: getInvitationUrl(),
  });

  if (error || !data.user) {
    throw toInvitationError(error);
  }

  return { resent: Boolean(profile), userId: data.user.id };
}

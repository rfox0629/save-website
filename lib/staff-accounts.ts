import "server-only";

import type { AuthError } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ForbiddenError } from "@/lib/access-error";
import { toAssessmentChangeError } from "@/lib/assessment-change";
import { toHistoryEntry, type HistoryEntry } from "@/lib/assessment-history";
import { toActorIdentity } from "@/lib/attribution";
import { getInvitationUrl } from "@/lib/base-url";
import { CONFIDENTIALITY_VERSION } from "@/lib/confidentiality";
import {
  requireAdminPageAccess,
  requireReviewerMutationAccess,
} from "@/lib/review";
import { getAuthenticators, isStaffRole } from "@/lib/staff-session";
import { createAdminClient } from "@/lib/supabase/admin";
import type { StaffAuditEvent } from "@/lib/supabase/types";

/**
 * Staff accounts: who may assess ministries, and every change to that.
 *
 * Only an administrator reaches these. Each change is one database function
 * (staff_account_change) that checks the rules again and writes the history in
 * the same transaction; see
 * supabase/migrations/20261230140000_staff_accounts_and_two_step_sign_in.sql.
 */

export type StaffAccount = {
  authenticators: number;
  deactivatedAt: string | null;
  email: string | null;
  hasSignedIn: boolean;
  id: string;
  isMe: boolean;
  lastSignInAt: string | null;
  name: string | null;
  /** A request to reset their authenticators that nobody has confirmed yet. */
  resetRequest: { by: string; isMine: boolean; reason: string | null } | null;
  role: "admin" | "reviewer";
  rulesAcceptedAt: string | null;
};

const RESET_REQUEST_HOURS = 24;

/** The newest request in the last day that no reset has used. */
function getResetRequest(
  events: StaffAuditEvent[],
  accountId: string,
  adminId: string,
): StaffAccount["resetRequest"] {
  const latest = events.find(
    (event) =>
      event.subject_id === accountId &&
      (event.action === "staff_mfa_reset_requested" ||
        event.action === "staff_mfa_reset"),
  );

  if (
    latest?.action !== "staff_mfa_reset_requested" ||
    Date.parse(latest.occurred_at) <
      Date.now() - RESET_REQUEST_HOURS * 3_600_000
  ) {
    return null;
  }

  return {
    by: latest.actor_name ?? latest.actor_email ?? "An administrator",
    isMine: latest.actor_id === adminId,
    reason: latest.reason,
  };
}

export async function getStaffAccounts(): Promise<{
  accounts: StaffAccount[];
  history: HistoryEntry[];
}> {
  const { user: me } = await requireAdminPageAccess();
  const admin = createAdminClient();
  const [profiles, history] = await Promise.all([
    admin
      .from("profiles")
      .select(
        "id, role, display_name, deactivated_at, confidentiality_acknowledged_at, confidentiality_version",
      )
      .in("role", ["admin", "reviewer"])
      .order("display_name"),
    admin
      .from("staff_audit_events")
      .select("*")
      .like("action", "staff_%")
      .order("occurred_at", { ascending: false })
      .limit(200),
  ]);

  if (profiles.error || history.error) {
    throw new Error("The staff accounts could not be read.");
  }

  const events = history.data as StaffAuditEvent[];
  const accounts = await Promise.all(
    profiles.data.map(async (profile): Promise<StaffAccount> => {
      const { data } = await admin.auth.admin.getUserById(profile.id);

      return {
        authenticators: data.user ? getAuthenticators(data.user).length : 0,
        deactivatedAt: profile.deactivated_at,
        email: data.user?.email ?? null,
        hasSignedIn: Boolean(data.user?.last_sign_in_at),
        id: profile.id,
        isMe: profile.id === me.id,
        lastSignInAt: data.user?.last_sign_in_at ?? null,
        name: profile.display_name,
        resetRequest: getResetRequest(events, profile.id, me.id),
        role: profile.role as StaffAccount["role"],
        rulesAcceptedAt:
          profile.confidentiality_version === CONFIDENTIALITY_VERSION
            ? profile.confidentiality_acknowledged_at
            : null,
      };
    }),
  );

  return { accounts, history: events.map(toHistoryEntry) };
}

async function requireAdministrator() {
  const { profile, user } = await requireReviewerMutationAccess();

  if (profile?.role !== "admin") {
    throw new ForbiddenError(
      "Only an administrator can manage staff accounts.",
    );
  }

  return toActorIdentity(user, profile);
}

const invitationSchema = z.object({
  email: z.string("Enter their email address.").trim().email({
    message: "Enter a valid email address.",
  }),
  name: z
    .string("Enter their full name.")
    .trim()
    .min(2, "Enter their full name.")
    .max(120, "Keep the name to 120 characters or fewer."),
  role: z.enum(["admin", "reviewer"], "Choose Reviewer or Administrator."),
});

function toInvitationError(error: AuthError | null) {
  switch (error?.code) {
    case "email_exists":
      return new Error(
        "That address already has a SAVE account. Staff need an address of their own for SAVE work.",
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
      console.error("A staff invitation could not be sent", error);
      return new Error("The invitation could not be sent. Try again.");
  }
}

/**
 * Emails an invitation and gives the new account its role. Until the person
 * has chosen a password, set up two-step sign-in and accepted the
 * confidentiality rules, the account opens nothing.
 */
export async function inviteStaff(values: {
  email: unknown;
  name: unknown;
  role: unknown;
}): Promise<{ resent: boolean }> {
  const actor = await requireAdministrator();
  const parsed = invitationSchema.safeParse(values);

  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message);
  }

  const { email, name, role } = parsed.data;
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { full_name: name },
    redirectTo: getInvitationUrl(),
  });

  if (error || !data.user) {
    throw toInvitationError(error);
  }

  // Someone invited before who has not signed in yet: the email has gone out
  // again, and their account stays as it was set up.
  const { data: existing } = await admin
    .from("profiles")
    .select("role, deactivated_at")
    .eq("id", data.user.id)
    .maybeSingle();

  if (existing && isStaffRole(existing.role) && !existing.deactivated_at) {
    return { resent: true };
  }

  const { error: refusal } = await admin.rpc("staff_account_change", {
    p_actor: actor,
    p_change: "staff_invited",
    p_display_name: name,
    p_email: email,
    p_reason: null,
    p_role: role,
    p_user_id: data.user.id,
  });

  if (refusal) {
    throw toAssessmentChangeError(refusal);
  }

  revalidatePath("/admin/staff");

  return { resent: false };
}

const changeSchema = z.object({
  change: z.enum([
    "staff_deactivated",
    "staff_mfa_reset",
    "staff_mfa_reset_requested",
    "staff_reactivated",
    "staff_role_changed",
  ]),
  reason: z.string().nullish(),
  role: z.string().nullish(),
});

/** Changes another staff member's role or access, or resets a lost authenticator. */
export async function changeStaffAccount(userId: string, values: unknown) {
  const actor = await requireAdministrator();
  const parsed = changeSchema.safeParse(values);

  if (!parsed.success) {
    throw new Error("Choose what to change.");
  }

  const { change, reason, role } = parsed.data;
  const { error } = await createAdminClient().rpc("staff_account_change", {
    p_actor: actor,
    p_change: change,
    p_display_name: null,
    p_email: null,
    p_reason: reason ?? null,
    p_role: role ?? null,
    p_user_id: userId,
  });

  if (error) {
    throw toAssessmentChangeError(error);
  }

  revalidatePath("/admin/staff");
}

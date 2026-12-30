import { createClient } from "@supabase/supabase-js";

import { CONFIDENTIALITY_VERSION } from "../../lib/confidentiality";
import { adminClient, anonKey, supabaseUrl } from "./env";
import type { Identity } from "./identities";
import { totpCode } from "./totp";

/**
 * A staff account that has finished signing in for the first time, as
 * 09-staff-accounts.spec.ts does through the pages: a named profile, an
 * authenticator, and the confidentiality rules accepted. With
 * `firstSignIn: false` only the named account exists.
 */
export async function createStaff(
  identity: Identity,
  { firstSignIn = true } = {},
) {
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email: identity.email,
    email_confirm: true,
    password: identity.password,
  });

  if (error || !data.user) {
    throw new Error(`Could not create ${identity.email}: ${error?.message}`);
  }

  identity.userId = data.user.id;
  const { error: profileError } = await admin.from("profiles").insert({
    display_name: identity.displayName,
    id: identity.userId,
    role: identity.role,
  });

  if (profileError) {
    throw new Error(`Profile for ${identity.email}: ${profileError.message}`);
  }

  if (!firstSignIn) {
    return identity;
  }

  const session = createClient(supabaseUrl(), anonKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  await session.auth.signInWithPassword(identity);
  const setup = await session.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: "E2E fixture authenticator",
    issuer: "SAVE Standard",
  });

  if (setup.error) {
    throw new Error(
      `Authenticator for ${identity.email}: ${setup.error.message}`,
    );
  }

  identity.totpSecret = setup.data.totp.secret;
  const { error: codeError } = await session.auth.mfa.challengeAndVerify({
    code: totpCode(identity.totpSecret),
    factorId: setup.data.id,
  });
  const { error: rulesError } = await admin.rpc("staff_record_own_security", {
    p_action: "staff_confidentiality_acknowledged",
    p_actor: {
      email: identity.email,
      id: identity.userId,
      name: identity.displayName,
    },
    p_display_name: null,
    p_version: CONFIDENTIALITY_VERSION,
  });

  if (codeError || rulesError) {
    throw new Error(
      `First sign-in of ${identity.email}: ${(codeError ?? rulesError)?.message}`,
    );
  }

  return identity;
}

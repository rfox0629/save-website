import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Identity } from "./identities";
import { totpCode } from "./totp";

/**
 * The E2E suite only ever talks to a local Supabase stack. Every helper goes
 * through here, so a misconfigured environment fails before anything is
 * written anywhere.
 */
export function supabaseUrl() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();

  if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(host)) {
    throw new Error(
      `Refusing to run E2E against a non-local Supabase (${host || "unset"}). ` +
        "Start the local stack with `supabase start` and export its URL and keys.",
    );
  }

  return url;
}

function requireEnv(name: string) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} must be set for the E2E suite.`);
  }

  return value;
}

export function adminClient(): SupabaseClient {
  return createClient(supabaseUrl(), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export function anonKey() {
  return requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
}

const signedInClients = new Map<string, SupabaseClient>();

/**
 * A client signed in as one test identity, for checks below the UI (RLS).
 * Staff sign in fully, code included: see `passwordOnlyClient` for less.
 * Sessions are reused within a worker: Auth allows only 30 sign-ins per five
 * minutes per address, and the suite signs in through the UI as well.
 */
export async function signedInClient(identity: Identity) {
  const cached = signedInClients.get(identity.email);

  if (cached) {
    return cached;
  }

  const client = await passwordOnlyClient(identity);

  if (identity.totpSecret) {
    const { data } = await client.auth.mfa.listFactors();
    const { error } = await client.auth.mfa.challengeAndVerify({
      code: totpCode(identity.totpSecret),
      factorId: data?.totp[0]?.id ?? "",
    });

    if (error) {
      throw new Error(`Code for ${identity.email}: ${error.message}`);
    }
  }

  signedInClients.set(identity.email, client);
  return client;
}

/** Signed in with the password and nothing else, as a stolen password would. */
export async function passwordOnlyClient(identity: Identity) {
  const client = createClient(supabaseUrl(), anonKey(), {
    auth: { autoRefreshToken: true, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword(identity);

  if (error) {
    throw new Error(`Could not sign in ${identity.email}: ${error.message}`);
  }

  return client;
}

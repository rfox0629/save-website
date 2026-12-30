import { adminClient, supabaseUrl } from "./support/env";
import { newRunState, saveRunState, type Identity } from "./support/identities";
import { createStaff } from "./support/staff";

/**
 * Seeds the staff and comparison identities the journey needs. The ministry
 * under test is NOT seeded: it registers itself through /register, exactly as a
 * real ministry would.
 *
 * Staff have been through their first sign-in: see support/staff.ts.
 */
async function createUser(identity: Identity) {
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email: identity.email,
    password: identity.password,
    email_confirm: true,
  });

  if (error || !data.user) {
    throw new Error(`Could not create ${identity.email}: ${error?.message}`);
  }

  return data.user.id;
}

export default async function globalSetup() {
  supabaseUrl(); // refuses anything that is not a local stack
  const admin = adminClient();
  const state = newRunState();

  await createStaff(state.author);
  await createStaff(state.reviewer);

  state.donor.userId = await createUser(state.donor);
  const { error: donorError } = await admin.from("profiles").insert({
    id: state.donor.userId,
    role: state.donor.role,
    display_name: state.donor.displayName,
  });

  if (donorError) {
    throw new Error(`Donor profile: ${donorError.message}`);
  }

  // A second ministry, so permission tests can try to reach another
  // organisation's records.
  const other = state.otherMinistry;
  other.userId = await createUser(other);
  const { data: org, error: orgError } = await admin
    .from("organizations")
    .insert({
      legal_name: `E2E Other Ministry ${state.runId}`,
      status: "inquiry_submitted",
    })
    .select("id")
    .single();

  if (orgError || !org) {
    throw new Error(`Other ministry org: ${orgError?.message}`);
  }

  other.organizationId = org.id;
  const { error: otherProfileError } = await admin.from("profiles").insert({
    id: other.userId,
    role: "ministry",
    organization_id: org.id,
  });

  if (otherProfileError) {
    throw new Error(`Other ministry profile: ${otherProfileError.message}`);
  }

  const { data: app, error: appError } = await admin
    .from("applications")
    .insert({ organization_id: org.id, status: "inquiry_submitted" })
    .select("id")
    .single();

  if (appError || !app) {
    throw new Error(`Other ministry application: ${appError?.message}`);
  }

  other.applicationId = app.id;
  saveRunState(state);
}

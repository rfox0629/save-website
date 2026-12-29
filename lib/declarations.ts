import "server-only";

import { toActorIdentity } from "@/lib/attribution";
import {
  DeclarationError,
  DeclaredConflictError,
  parseDeclaration,
  type DeclarationRole,
  type DeclarationStage,
} from "@/lib/declaration-shared";
import { createAdminClient } from "@/lib/supabase/admin";

export * from "@/lib/declaration-shared";

type Actor = Parameters<typeof toActorIdentity>[0];
type Profile = Parameters<typeof toActorIdentity>[1];
type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * Whether this person has ever declared a conflict on this application. Any
 * such declaration stops them acting on it, whatever they declare later.
 */
async function hasDeclaredConflict(
  admin: AdminClient,
  applicationId: string,
  userId: string,
) {
  const { count, error } = await admin
    .from("assessment_declarations")
    .select("id", { count: "exact", head: true })
    .eq("application_id", applicationId)
    .eq("declarant_id", userId)
    .eq("has_disqualifying_conflict", true);

  if (error) {
    // Fail closed: without the record SAVE cannot show the person is clear.
    throw new Error(
      "The conflict-of-interest record could not be read, so this action was not taken.",
    );
  }

  return (count ?? 0) > 0;
}

async function hasClearDeclaration(
  admin: AdminClient,
  applicationId: string,
  userId: string,
  role: DeclarationRole,
) {
  const { count, error } = await admin
    .from("assessment_declarations")
    .select("id", { count: "exact", head: true })
    .eq("application_id", applicationId)
    .eq("declarant_id", userId)
    .eq("role", role)
    .eq("has_disqualifying_conflict", false);

  if (error) {
    throw new Error(
      "The conflict-of-interest record could not be read, so this action was not taken.",
    );
  }

  return (count ?? 0) > 0;
}

/**
 * Whether this person may read evidence SAVE keeps from anyone with a tie to
 * the ministry: they have declared on this assessment, and never a conflict.
 * No declaration, or a record that cannot be read, is a no.
 */
export async function isClearOfConflict(
  admin: AdminClient,
  applicationId: string,
  userId: string,
) {
  const { data, error } = await admin
    .from("assessment_declarations")
    .select("has_disqualifying_conflict")
    .eq("application_id", applicationId)
    .eq("declarant_id", userId);

  return (
    !error &&
    data.length > 0 &&
    data.every((declaration) => !declaration.has_disqualifying_conflict)
  );
}

/**
 * Records a conflict-of-interest declaration and decides whether the person
 * may act. Call it before the action changes anything.
 *
 * - `everyTime`: a declaration must come with this request (second reviewer,
 *   assessment lead). Otherwise one on record for this role is enough (the
 *   Brief author declares once per application).
 * - A conflict declared now or earlier refuses the action. A newly declared
 *   conflict is recorded first, so the record shows it.
 */
export async function requireClearDeclaration(params: {
  admin: AdminClient;
  applicationId: string;
  applicationStatus?: string | null;
  briefVersionId?: string | null;
  declaration: unknown;
  everyTime: boolean;
  profile: Profile;
  role: DeclarationRole;
  stage: DeclarationStage;
  user: Actor;
}) {
  const declaration = parseDeclaration(params.declaration);

  if (!declaration) {
    if (
      params.everyTime ||
      !(await hasClearDeclaration(
        params.admin,
        params.applicationId,
        params.user.id,
        params.role,
      ))
    ) {
      throw new DeclarationError();
    }
  }

  if (declaration) {
    const identity = toActorIdentity(params.user, params.profile);

    const { error } = await params.admin
      .from("assessment_declarations")
      .insert({
        application_id: params.applicationId,
        application_status: params.applicationStatus ?? null,
        brief_version_id: params.briefVersionId ?? null,
        declarant_email: identity.email ?? null,
        declarant_id: params.user.id,
        declarant_name: identity.name ?? null,
        has_disqualifying_conflict: declaration.hasDisqualifyingConflict,
        relationships: declaration.relationships,
        role: params.role,
        stage: params.stage,
      });

    if (error) {
      throw new Error(
        `The conflict-of-interest declaration could not be recorded, so this action was not taken. ${error.message}`,
      );
    }
  }

  if (
    await hasDeclaredConflict(
      params.admin,
      params.applicationId,
      params.user.id,
    )
  ) {
    throw new DeclaredConflictError();
  }
}

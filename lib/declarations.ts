import "server-only";

import {
  revalidateAssessment,
  toAssessmentChangeError,
} from "@/lib/assessment-change";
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
 * Whether this person has written any of this application's Brief: each author
 * declares, once, in the same transaction as their first change to its wording.
 */
export async function hasAuthorDeclaration(
  admin: AdminClient,
  applicationId: string,
  userId: string,
) {
  const { count } = await admin
    .from("assessment_declarations")
    .select("id", { count: "exact", head: true })
    .eq("application_id", applicationId)
    .eq("declarant_id", userId)
    .eq("role", "brief_author")
    .eq("has_disqualifying_conflict", false);

  return (count ?? 0) > 0;
}

/**
 * Refuses someone who has ever declared a conflict on this application. The
 * database functions refuse their changes by themselves; this is for what is
 * not one of them (the roadmap, Voice Alignment requests, the AI summary), and
 * for work that starts long before its change is recorded.
 */
export async function assertNoDeclaredConflict(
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
    throw new Error(
      "Your conflict-of-interest declarations could not be read.",
    );
  }

  if (count) {
    throw new DeclaredConflictError();
  }
}

/**
 * Reads the declaration sent with a request, before the action it is for.
 *
 * - A clear declaration is returned. The database function that takes the
 *   action records it in the same transaction, so there is never one without
 *   the other, and refuses anyone who ever declared a conflict on this
 *   application, whatever they declare later.
 * - A declared conflict is recorded here, by itself, so that the record shows
 *   it, and the action is refused. If that person had already worked on the
 *   assessment, a standing approval is withdrawn with it.
 * - `required`: a declaration must come with this request (second reviewer,
 *   assessment lead). The Brief author declares once per application, so none
 *   is returned as null and the database looks for the one on record.
 */
export async function takeDeclaration(params: {
  admin: AdminClient;
  applicationId: string;
  declaration: unknown;
  profile: Profile;
  required: boolean;
  role: DeclarationRole;
  stage: DeclarationStage;
  user: Actor;
}): Promise<{ relationships: string } | null> {
  const { admin, applicationId } = params;
  const declaration = parseDeclaration(params.declaration);

  if (!declaration) {
    if (params.required) {
      throw new DeclarationError();
    }

    return null;
  }

  if (!declaration.hasDisqualifyingConflict) {
    return { relationships: declaration.relationships };
  }

  const { error } = await admin.rpc("assessment_declare_conflict", {
    p_actor: toActorIdentity(params.user, params.profile),
    p_application_id: applicationId,
    p_relationships: declaration.relationships,
    p_role: params.role,
    p_stage: params.stage,
  });

  if (error) {
    throw toAssessmentChangeError(error);
  }

  revalidateAssessment(applicationId);

  throw new DeclaredConflictError();
}

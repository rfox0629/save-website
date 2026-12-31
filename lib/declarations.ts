import "server-only";

import {
  revalidateAssessment,
  toAssessmentChangeError,
} from "@/lib/assessment-change";
import { toActorIdentity } from "@/lib/attribution";
import {
  DECLARE_CONFLICT_REQUIRED_MESSAGE,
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
 * Every application closed to this person by a conflict of interest they
 * declared. A tie is to the ministry, so one declaration covers all of its
 * applications (the database decides which: staff_conflicts). The server reads
 * with the service role, which row-level security does not limit, so whatever
 * shows staff an assessment asks here first. Fails closed.
 */
export async function getConflictedApplications(
  admin: AdminClient,
  userId: string,
): Promise<Set<string>> {
  const { data, error } = await admin.rpc("staff_conflicts", {
    p_person_id: userId,
  });

  if (error) {
    throw new Error(
      "Your conflict-of-interest declarations could not be read.",
    );
  }

  return new Set(data);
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
  const [{ count, error }, conflicts] = await Promise.all([
    admin
      .from("assessment_declarations")
      .select("id", { count: "exact", head: true })
      .eq("application_id", applicationId)
      .eq("declarant_id", userId),
    getConflictedApplications(admin, userId).catch(() => null),
  ]);

  return (
    !error &&
    Boolean(count) &&
    conflicts !== null &&
    !conflicts.has(applicationId)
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
  if ((await getConflictedApplications(admin, userId)).has(applicationId)) {
    throw new DeclaredConflictError();
  }
}

/**
 * Records a conflict of interest outside any action: staff step aside as soon
 * as they know, not when they next try to do something.
 */
export async function declareConflict(params: {
  applicationId: string;
  profile: Profile;
  relationships: unknown;
  user: Actor;
}) {
  const relationships =
    typeof params.relationships === "string" ? params.relationships.trim() : "";

  if (!relationships || relationships.length > 2000) {
    throw new DeclarationError(DECLARE_CONFLICT_REQUIRED_MESSAGE);
  }

  const { error } = await createAdminClient().rpc(
    "assessment_declare_conflict",
    {
      p_actor: toActorIdentity(params.user, params.profile),
      p_application_id: params.applicationId,
      p_relationships: relationships,
      p_role: "staff_member",
      p_stage: "stepping_aside",
    },
  );

  if (error) {
    throw toAssessmentChangeError(error);
  }

  revalidateAssessment(params.applicationId);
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

/**
 * Conflict-of-interest declarations (founder decision, December 2026).
 *
 * Before the assessment lead, the Brief author or the second reviewer acts on
 * an assessment, they declare any relationship with the ministry. Nothing is
 * pre-selected: the person must write their relationships (or "None") and
 * choose one answer. A declared conflict is recorded and stops that person
 * acting on the assessment.
 *
 * Pure: shared by the form and the server.
 */

export type DeclarationRole =
  | "assessment_lead"
  | "brief_author"
  | "second_reviewer"
  | "staff_member";

export type DeclarationStage =
  | "inquiry_approval"
  | "formal_decision"
  | "publication"
  | "brief_authoring"
  | "brief_approval"
  | "brief_send_back"
  | "decline_proposal"
  | "decline_approval"
  | "decline_send_back"
  | "stepping_aside";

export type DeclarationInput = {
  hasDisqualifyingConflict: boolean;
  relationships: string;
};

export const DECLARATION_INTRO =
  "Before you act on this assessment, declare any relationship with this ministry: as a founder, staff member, board member, volunteer, donor, family member, or through any financial tie.";

export const DECLARATION_RELATIONSHIPS_LABEL =
  "Relationships with this ministry, its leaders, board or donors (write “None” if there are none)";

export const DECLARATION_NO_CONFLICT =
  "I have no conflict of interest that prevents me from acting on this assessment.";

export const DECLARATION_CONFLICT =
  "I have a conflict of interest that prevents me from acting on this assessment.";

export const DECLARED_CONFLICT_MESSAGE =
  "You declared a conflict of interest, so you cannot act on this assessment. Your declaration has been recorded.";

export const DECLARE_CONFLICT_REQUIRED_MESSAGE =
  "Describe your relationship with this ministry (2,000 characters or fewer).";

export const DECLARATION_REQUIRED_MESSAGE =
  "Complete the conflict-of-interest declaration before you act on this assessment: describe any relationships (or write “None”) and choose one answer.";

export const DECLARATION_ROLE_LABEL: Record<DeclarationRole, string> = {
  assessment_lead: "Assessment lead",
  brief_author: "Brief author",
  second_reviewer: "Second reviewer",
  staff_member: "SAVE staff",
};

/** A request that is missing or malformed: answered with 400. */
export class DeclarationError extends Error {
  constructor(message = DECLARATION_REQUIRED_MESSAGE) {
    super(message);
    this.name = "DeclarationError";
  }
}

/** A declared conflict: refused with 403, after the declaration is recorded. */
export class DeclaredConflictError extends Error {
  constructor() {
    super(DECLARED_CONFLICT_MESSAGE);
    this.name = "DeclaredConflictError";
  }
}

export function declarationErrorStatus(error: unknown): 400 | 403 | null {
  if (error instanceof DeclaredConflictError) {
    return 403;
  }

  if (error instanceof DeclarationError) {
    return 400;
  }

  return null;
}

/**
 * Reads a declaration from a request body. The conflict answer must be an
 * explicit boolean: a missing answer is never read as "no conflict".
 * Returns null when no declaration was sent at all.
 */
export function parseDeclaration(value: unknown): DeclarationInput | null {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== "object" || Array.isArray(value)) {
    throw new DeclarationError();
  }

  const record = value as Record<string, unknown>;
  const relationships =
    typeof record.relationships === "string" ? record.relationships.trim() : "";
  const conflict = record.has_disqualifying_conflict;

  if (relationships.length === 0 || typeof conflict !== "boolean") {
    throw new DeclarationError();
  }

  if (relationships.length > 2000) {
    throw new DeclarationError(
      "Keep the relationships description under 2,000 characters.",
    );
  }

  return { hasDisqualifyingConflict: conflict, relationships };
}

/** The body field a form sends, from its two controls (null = not chosen). */
export function toDeclarationPayload(
  relationships: string,
  answer: "conflict" | "no_conflict" | null,
) {
  return {
    has_disqualifying_conflict: answer === null ? null : answer === "conflict",
    relationships,
  };
}

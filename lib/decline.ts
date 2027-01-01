import "server-only";

import { changeAssessment } from "@/lib/assessment-change";
import { toActorIdentity } from "@/lib/attribution";
import { takeDeclaration } from "@/lib/declarations";
import { requireReviewerMutationAccess } from "@/lib/review";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Declining an application (USA-387).
 *
 * SAVE can decline one once its Complete Application is in, without writing a
 * Brief. One person proposes it with the reasons the ministry will read, and
 * nothing happens until a second person, who is not the first, approves it. At
 * least one of them is an administrator. The database enforces all of it, and
 * refuses an approval once the application has changed since the proposal
 * (supabase/migrations/20270101120000_declining_takes_two_people.sql).
 *
 * AI has no part in this: it neither proposes nor approves.
 */

type Person = { email: string | null; id: string; name: string | null };

const nameOf = ({ email, name }: Pick<Person, "email" | "name">) =>
  name ?? email ?? "a SAVE reviewer";

export type OpenDecline = {
  /** An administrator proposed it, or is the one looking at it. */
  hasAdministrator: boolean;
  id: string;
  /** The person looking at it proposed it. */
  isMine: boolean;
  /** Why it can no longer be approved by anyone. Null while it can. */
  problem: string | null;
  proposedAt: string;
  proposedBy: string;
  reasons: string;
};

export type DeclineState = {
  open: OpenDecline | null;
  /** Who proposed the decline that was approved last. */
  lastProposedBy: string | null;
};

/** Staff only: call after the page's own access check. */
export async function getDeclineState(
  applicationId: string,
  viewer: { id: string; isAdmin: boolean },
): Promise<DeclineState> {
  const admin = createAdminClient();
  const [open, approved] = await Promise.all([
    admin.rpc("decline_proposal_open", { p_application_id: applicationId }),
    admin
      .from("decline_proposals")
      .select("proposed_actor_name, proposed_actor_email")
      .eq("application_id", applicationId)
      .eq("outcome", "approved")
      .order("outcome_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (open.error || approved.error) {
    throw new Error("The proposal to decline could not be read.");
  }

  const proposal = open.data as {
    by_administrator: boolean;
    id: string;
    problem: string | null;
    proposed_at: string;
    proposed_by: Person;
    reasons: string;
  } | null;

  return {
    lastProposedBy: approved.data
      ? nameOf({
          email: approved.data.proposed_actor_email,
          name: approved.data.proposed_actor_name,
        })
      : null,
    open: proposal && {
      hasAdministrator: proposal.by_administrator || viewer.isAdmin,
      id: proposal.id,
      isMine: proposal.proposed_by.id === viewer.id,
      problem: proposal.problem,
      proposedAt: proposal.proposed_at,
      proposedBy: nameOf(proposal.proposed_by),
      reasons: proposal.reasons,
    },
  };
}

export const DECLINE_ACTIONS = [
  "propose",
  "approve",
  "send_back",
  "withdraw",
] as const;

export type DeclineAction = (typeof DECLINE_ACTIONS)[number];

const STAGE = {
  approve: "decline_approval",
  propose: "decline_proposal",
  send_back: "decline_send_back",
} as const;

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

export async function changeDecline(params: {
  action: unknown;
  applicationId: string;
  declaration?: unknown;
  note?: unknown;
  /** The proposal the person was shown. */
  proposalId?: unknown;
  reasons?: unknown;
}) {
  const { profile, user } = await requireReviewerMutationAccess();
  const { applicationId } = params;
  const action = DECLINE_ACTIONS.find((item) => item === params.action);

  if (!action) {
    throw new Error("Choose what to do with the proposal to decline.");
  }

  const proposalId = text(params.proposalId);

  if (action !== "propose" && !proposalId) {
    throw new Error("Reload the page: the proposal to decline is missing.");
  }

  const admin = createAdminClient();
  const shared = {
    p_actor: toActorIdentity(user, profile),
    p_application_id: applicationId,
  };

  if (action === "withdraw") {
    await changeAssessment(admin, applicationId, () => ({
      call: () =>
        admin.rpc("assessment_withdraw_decline", {
          ...shared,
          p_proposal_id: proposalId,
        }),
    }));
    return;
  }

  // Both people declare any conflict of interest, every time.
  const declaration = await takeDeclaration({
    admin,
    applicationId,
    declaration: params.declaration,
    profile,
    required: true,
    role: action === "propose" ? "assessment_lead" : "second_reviewer",
    stage: STAGE[action],
    user,
  });

  await changeAssessment(admin, applicationId, () => ({
    call: () => {
      switch (action) {
        case "propose":
          return admin.rpc("assessment_propose_decline", {
            ...shared,
            p_declaration: declaration,
            p_reasons: text(params.reasons),
          });
        case "approve":
          return admin.rpc("assessment_approve_decline", {
            ...shared,
            p_declaration: declaration,
            p_proposal_id: proposalId,
          });
        case "send_back":
          return admin.rpc("assessment_send_back_decline", {
            ...shared,
            p_declaration: declaration,
            p_note: text(params.note),
            p_proposal_id: proposalId,
          });
      }
    },
  }));
}

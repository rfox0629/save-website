"use client";

import { useState } from "react";

import {
  DeclarationFields,
  EMPTY_DECLARATION,
  declarationPayload,
  isDeclarationComplete,
  type DeclarationState,
} from "@/components/assessment/declaration-fields";
import {
  ErrorText,
  isReason,
  postJson,
  REASON_HELP,
  useAction,
} from "@/components/dashboard/workspace-actions";
import {
  Btn,
  Callout,
  Field,
  Textarea,
  formatDate,
} from "@/components/save/primitives";
import type { OpenDecline } from "@/lib/decline";

/**
 * Declining an application without a Brief (USA-387). One person proposes it,
 * in the words the ministry will read; a different one approves it or sends it
 * back. Until then nothing has been decided, and the ministry sees nothing.
 */
export function DeclineControls({
  applicationId,
  proposal,
}: {
  applicationId: string;
  proposal: OpenDecline | null;
}) {
  if (!proposal) {
    return (
      <details className="rounded-md border border-hairline px-4 py-3">
        <summary className="save-focus-ring cursor-pointer text-sm font-semibold text-ink-800">
          Decline this application instead
        </summary>
        <div className="mt-3">
          <ProposeForm applicationId={applicationId} />
        </div>
      </details>
    );
  }

  return (
    <div className="space-y-4" data-decline-proposal>
      <Callout title="Proposed: decline this application" tone="clay">
        <p>
          {proposal.isMine ? "You" : proposal.proposedBy} proposed this on{" "}
          {formatDate(proposal.proposedAt)}. Nothing is decided, and the
          ministry sees nothing, until a second person approves it.
        </p>
        <p className="mt-2 font-semibold">What the ministry would read</p>
        <p className="whitespace-pre-line">{proposal.reasons}</p>
      </Callout>

      {proposal.problem ? (
        <>
          <Callout title="This can no longer be approved" tone="ink">
            {proposal.problem}
          </Callout>
          <ProposeForm
            applicationId={applicationId}
            reasons={proposal.reasons}
          />
        </>
      ) : proposal.isMine ? null : (
        <ReviewForm applicationId={applicationId} proposal={proposal} />
      )}
      {proposal.isMine ? (
        <WithdrawButton applicationId={applicationId} id={proposal.id} />
      ) : null}
    </div>
  );
}

const declinePath = (applicationId: string) =>
  `/api/applications/${applicationId}/decline`;

function ProposeForm({
  applicationId,
  reasons: earlier = "",
}: {
  applicationId: string;
  reasons?: string;
}) {
  const { error, pending, run } = useAction();
  const [reasons, setReasons] = useState(earlier);
  const [declaration, setDeclaration] =
    useState<DeclarationState>(EMPTY_DECLARATION);

  return (
    <div className="space-y-3">
      <p className="text-caption leading-relaxed text-ink-500">
        SAVE does not complete this assessment. There is no result, no Brief and
        nothing for donors. This is not a Not Recommended result: that is a
        completed assessment, and needs an approved Brief. A different reviewer
        has to approve the decline, and one of the two of you has to be an
        administrator.
      </p>
      <Field
        help="The ministry reads this once the decline is approved. Say what SAVE decided and why, in terms it can act on (at least 10 characters). Internal reasoning belongs in a reviewer note."
        label="Reasons for the ministry"
        required
      >
        <Textarea
          onChange={(event) => setReasons(event.target.value)}
          rows={4}
          value={reasons}
        />
      </Field>
      <DeclarationFields
        onChange={setDeclaration}
        role="assessment_lead"
        value={declaration}
      />
      <Btn
        disabled={
          pending || !isReason(reasons) || !isDeclarationComplete(declaration)
        }
        onClick={() =>
          run(
            () =>
              postJson(declinePath(applicationId), {
                action: "propose",
                declaration: declarationPayload(declaration),
                reasons,
              }),
            "Unable to propose the decline.",
          )
        }
        size="sm"
      >
        {pending ? "Proposing…" : "Propose declining"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function ReviewForm({
  applicationId,
  proposal,
}: {
  applicationId: string;
  proposal: OpenDecline;
}) {
  const { error, pending, run } = useAction();
  const [note, setNote] = useState("");
  const [declaration, setDeclaration] =
    useState<DeclarationState>(EMPTY_DECLARATION);
  const answer = (action: "approve" | "send_back") =>
    run(
      () =>
        postJson(declinePath(applicationId), {
          action,
          declaration: declarationPayload(declaration),
          note,
          proposal_id: proposal.id,
        }),
      action === "approve"
        ? "Unable to approve the decline."
        : "Unable to send the decline back.",
    );
  const declared = isDeclarationComplete(declaration);

  return (
    <div className="space-y-3">
      <p className="text-caption leading-relaxed text-ink-500">
        You are the second reviewer. Read the application and its evidence
        first. Approving declines the application at once, and the ministry
        reads the reasons above in its portal.
      </p>
      {proposal.hasAdministrator ? null : (
        <Callout title="An administrator has to approve this" tone="ink">
          One of the two people who decline an application has to be an
          administrator. You can still send it back.
        </Callout>
      )}
      <DeclarationFields
        onChange={setDeclaration}
        role="second_reviewer"
        value={declaration}
      />
      <Btn
        disabled={pending || !declared || !proposal.hasAdministrator}
        onClick={() => answer("approve")}
        size="sm"
      >
        {pending ? "Saving…" : "Approve and decline the application"}
      </Btn>
      <Field
        help={`For staff only. ${REASON_HELP}`}
        label="Or say why you are sending it back"
      >
        <Textarea
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          value={note}
        />
      </Field>
      <Btn
        disabled={pending || !declared || !isReason(note)}
        onClick={() => answer("send_back")}
        size="sm"
        variant="secondary"
      >
        Send back
      </Btn>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function WithdrawButton({
  applicationId,
  id,
}: {
  applicationId: string;
  id: string;
}) {
  const { error, pending, run } = useAction();

  return (
    <div>
      <Btn
        disabled={pending}
        onClick={() =>
          run(
            () =>
              postJson(declinePath(applicationId), {
                action: "withdraw",
                proposal_id: id,
              }),
            "Unable to withdraw the proposal.",
          )
        }
        size="sm"
        variant="secondary"
      >
        {pending ? "Withdrawing…" : "Withdraw proposal"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

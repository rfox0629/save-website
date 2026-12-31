"use client";

import { useState } from "react";

import {
  ErrorText,
  isReason,
  postJson,
  REASON_HELP,
  useAction,
} from "@/components/dashboard/workspace-actions";
import {
  DeclarationFields,
  EMPTY_DECLARATION,
  declarationPayload,
  isDeclarationComplete,
  type DeclarationState,
} from "@/components/assessment/declaration-fields";
import {
  Badge,
  Btn,
  Callout,
  Field,
  Select,
  Textarea,
  formatDate,
} from "@/components/save/primitives";
import type { BriefApprovalBasis } from "@/lib/brief-review";
import {
  SAVE_DECISION_LABEL,
  SAVE_DECISIONS,
  type SaveDecision,
} from "@/lib/decision-shared";

/**
 * The Brief's review state on the application workspace. Approval itself
 * happens on the Brief review screen, where the reviewer sees the Brief
 * exactly as donors will (decision F-4); this links there and offers
 * withdrawal.
 */
export function BriefApprovalControls({
  applicationId,
  approvedAt,
  approvedByEmail,
  isAuthor,
  reviewNote,
  reviewOutcome,
  reviewedByEmail,
}: {
  applicationId: string;
  approvedAt: string | null;
  approvedByEmail: string | null;
  /** True when the signed-in reviewer wrote any of this brief. */
  isAuthor: boolean;
  reviewNote: string | null;
  reviewOutcome: string | null;
  reviewedByEmail: string | null;
}) {
  const { error, pending, run } = useAction();
  const approved = Boolean(approvedAt);

  return (
    <div>
      {!approved && reviewOutcome === "changes_requested" ? (
        <Callout title="A reviewer asked for changes" tone="clay">
          {reviewedByEmail ?? "An independent reviewer"} reviewed this brief and
          asked for changes rather than approving it.
          {reviewNote ? ` “${reviewNote}”` : ""} Revise the brief and it returns
          for another independent review.
        </Callout>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {approved ? (
          <Badge tone="sage">Second reviewer approved</Badge>
        ) : (
          <Badge tone="clay">Awaiting second reviewer</Badge>
        )}
      </div>

      {approved ? (
        <p className="mt-1.5 text-caption text-ink-500">
          Approved by {approvedByEmail ?? "another reviewer"}.
        </p>
      ) : (
        <p className="mt-1.5 text-caption leading-relaxed text-ink-500">
          A reviewer other than the author must approve this brief before it can
          reach donors.
        </p>
      )}

      {isAuthor && !approved ? (
        <p className="mt-2 text-caption leading-relaxed text-clay-700">
          You wrote some or all of this brief, so you cannot be its second
          reviewer.
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <Btn
          href={`/applications/${applicationId}/brief/review`}
          size="sm"
          variant="secondary"
        >
          {approved ? "Brief and history" : "Review the Brief"}
        </Btn>
        {approved ? (
          <Btn
            disabled={pending}
            onClick={() =>
              run(
                () =>
                  postJson("/api/brief/approve", {
                    application_id: applicationId,
                    approve: false,
                  }),
                "Unable to withdraw approval.",
              )
            }
            size="sm"
            variant="ghost"
          >
            {pending ? "Withdrawing…" : "Withdraw approval"}
          </Btn>
        ) : null}
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/**
 * The second reviewer's controls on the Brief review screen (decisions F-4,
 * F-5, F-7, M-2). The reviewer approves the document shown beside these
 * controls, on the score and record shown above them: both travel with the
 * approval, so nothing that changed meanwhile is approved. Each approval and
 * send-back carries the reviewer's conflict-of-interest declaration. Where the
 * external checks show a potential concern, the reviewer confirms it is
 * addressed in Areas for donor awareness (unchecked by default). Whoever
 * overrode the score can send the Brief back, but not approve it.
 */
export function BriefReviewControls({
  applicationId,
  approved,
  basis,
  contentHash,
  hasConcern,
  hasCautions,
  isAuthor,
  overrodeScore,
}: {
  applicationId: string;
  approved: boolean;
  basis: BriefApprovalBasis;
  contentHash: string;
  hasCautions: boolean;
  hasConcern: boolean;
  isAuthor: boolean;
  /** The signed-in reviewer overrode the score this Brief rests on. */
  overrodeScore: boolean;
}) {
  const { error, pending, run } = useAction();
  const [declaration, setDeclaration] =
    useState<DeclarationState>(EMPTY_DECLARATION);
  // Confirmed for the Brief on screen: a changed Brief needs it again.
  const [confirmedHash, setConfirmedHash] = useState<string | null>(null);
  const concernsAddressed = confirmedHash === contentHash;
  const [reason, setReason] = useState("");
  const declared = isDeclarationComplete(declaration);

  if (approved) {
    return (
      <Callout title="Approved" tone="sage">
        A second reviewer approved this exact Brief. Donors read this version.
      </Callout>
    );
  }

  if (isAuthor) {
    return (
      <Callout title="You wrote some or all of this Brief" tone="clay">
        Anyone who changes its wording is one of its authors, and cannot be its
        second reviewer. Another reviewer approves it here.
      </Callout>
    );
  }

  return (
    <div className="space-y-4">
      {overrodeScore ? (
        <Callout title="You overrode this score" tone="clay">
          Approving the Brief would be approving your own change to its score,
          so another reviewer does. You can still send it back with notes.
        </Callout>
      ) : null}

      <DeclarationFields
        onChange={setDeclaration}
        role="second_reviewer"
        value={declaration}
      />

      {hasConcern && !overrodeScore ? (
        <div className="space-y-2">
          {!hasCautions ? (
            <p className="text-caption leading-relaxed text-risk-700">
              The external checks show a potential concern, but Areas for donor
              awareness is empty. Send the Brief back so the author can address
              it.
            </p>
          ) : null}
          <label className="flex items-start gap-2.5 text-sm text-ink-800">
            <input
              checked={concernsAddressed}
              className="save-focus-ring mt-1"
              data-concerns-addressed=""
              onChange={(event) =>
                setConfirmedHash(event.target.checked ? contentHash : null)
              }
              type="checkbox"
            />
            <span>
              Each potential concern above is addressed in Areas for donor
              awareness.
            </span>
          </label>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Btn
          disabled={
            pending ||
            !declared ||
            overrodeScore ||
            (hasConcern && (!concernsAddressed || !hasCautions))
          }
          onClick={() =>
            run(
              () =>
                postJson("/api/brief/approve", {
                  application_id: applicationId,
                  basis,
                  concerns_addressed: hasConcern
                    ? concernsAddressed
                    : undefined,
                  content_hash: contentHash,
                  declaration: declarationPayload(declaration),
                }),
              "Unable to record approval.",
            )
          }
          size="sm"
        >
          {pending ? "Recording…" : "Approve this Brief"}
        </Btn>
        <Btn
          disabled={pending || !declared || !reason.trim()}
          onClick={() =>
            run(
              () =>
                postJson("/api/brief/approve", {
                  application_id: applicationId,
                  declaration: declarationPayload(declaration),
                  outcome: "changes_requested",
                  review_note: reason,
                }),
              "Unable to record the request for changes.",
            )
          }
          size="sm"
          variant="ghost"
        >
          {pending ? "Recording…" : "Send back with notes"}
        </Btn>
      </div>

      <Field
        help="Required to send the Brief back. The author sees this, so say what needs to change and why."
        label="Notes for the author"
      >
        <Textarea
          onChange={(event) => setReason(event.target.value)}
          rows={3}
          value={reason}
        />
      </Field>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/**
 * Whether this ministry appears in the SAVE library. Separate from publishing
 * a brief: a completed assessment is not the same decision as listing the
 * ministry for discovery. Admin only.
 */
export function LibraryVisibilityToggle({
  organizationId,
  visible,
}: {
  organizationId: string;
  visible: boolean;
}) {
  const { error, pending, run } = useAction();

  return (
    <div className="mt-4 border-t border-hairline pt-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <p className="text-caption font-semibold text-ink-900">
            Library listing
          </p>
          <p className="mt-0.5 text-caption text-ink-500">
            {visible ? "Listed in the SAVE library." : "Not listed."}
          </p>
        </div>
        <Btn
          disabled={pending}
          onClick={() =>
            run(
              () =>
                postJson(
                  `/api/organizations/${organizationId}/library-visibility`,
                  { visible: !visible },
                ),
              "Unable to change the library listing.",
            )
          }
          size="sm"
          variant={visible ? "ghost" : "secondary"}
        >
          {pending
            ? "Saving…"
            : visible
              ? "Remove from library"
              : "List in library"}
        </Btn>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/**
 * SAVE's formal assessment decision.
 *
 * Deliberately its own action rather than a status change or an inference from
 * the score. The notes reach the ministry, so the field says so — internal
 * reasoning belongs in a reviewer note. Once recorded it stands until evidence
 * collection is reopened and the Brief is approved again; a new decision then
 * replaces it, and the earlier one stays in the history.
 */
export function DecisionControls({
  applicationId,
  briefApprovedAt,
  decision,
  decisionActorEmail,
  decisionDate,
  decisionNotes,
  evidenceReopened,
}: {
  applicationId: string;
  /** The approval the decision would rest on: sent back with it. */
  briefApprovedAt: string | null;
  decision: string | null;
  decisionActorEmail: string | null;
  decisionDate: string | null;
  decisionNotes: string | null;
  evidenceReopened: boolean;
}) {
  const { error, pending, run } = useAction();
  const [choice, setChoice] = useState("approved");
  const [notes, setNotes] = useState("");
  const [declaration, setDeclaration] =
    useState<DeclarationState>(EMPTY_DECLARATION);

  const recorded = decision ? (
    <Callout
      title={`SAVE decision recorded: ${SAVE_DECISION_LABEL[decision as SaveDecision] ?? decision}`}
      tone={decision === "approved" ? "sage" : "clay"}
    >
      Recorded by {decisionActorEmail ?? "a SAVE administrator"}
      {decisionDate ? ` on ${formatDate(decisionDate)}` : ""}.
      {decisionNotes ? ` “${decisionNotes}”` : ""}
    </Callout>
  ) : null;

  if (recorded && !evidenceReopened) {
    return recorded;
  }

  if (!briefApprovedAt) {
    return (
      <>
        {recorded}
        <Callout
          title={
            recorded
              ? "Not ready for a new decision"
              : "Not ready for a decision"
          }
          tone="ink"
        >
          SAVE records its formal decision once a second reviewer has approved
          the donor brief. The score does not decide this, and neither does the
          first reviewer&rsquo;s proposed recommendation.
        </Callout>
      </>
    );
  }

  return (
    <div>
      {recorded ? <div className="mb-4">{recorded}</div> : null}
      <Field
        help={
          choice === "approved"
            ? "SAVE stands behind the Brief at the level it gives, Not Recommended included. It can then be published to donors."
            : "SAVE does not complete this assessment. There is no result and no Brief is published; one already published comes down. This is not a Not Recommended result: for that, choose Assessment completed."
        }
        label={recorded ? "New SAVE decision" : "SAVE decision"}
        required
      >
        <Select
          onChange={(event) => setChoice(event.target.value)}
          value={choice}
        >
          {SAVE_DECISIONS.map((value) => (
            <option key={value} value={value}>
              {SAVE_DECISION_LABEL[value]}
            </option>
          ))}
        </Select>
      </Field>
      <div className="mt-3">
        <Field
          help="The ministry reads this. Say what SAVE decided and why, in terms the ministry can act on (at least 10 characters). Internal reasoning belongs in a reviewer note."
          label="Decision notes for the ministry"
          required
        >
          <Textarea
            onChange={(event) => setNotes(event.target.value)}
            rows={4}
            value={notes}
          />
        </Field>
      </div>
      <div className="mt-3">
        <DeclarationFields
          onChange={setDeclaration}
          role="assessment_lead"
          value={declaration}
        />
      </div>
      <Btn
        className="mt-3"
        disabled={
          pending || !isReason(notes) || !isDeclarationComplete(declaration)
        }
        onClick={() =>
          run(
            () =>
              postJson(`/api/applications/${applicationId}/decision`, {
                approved_at: briefApprovedAt,
                declaration: declarationPayload(declaration),
                decision: choice,
                notes,
              }),
            "Unable to record the decision.",
          )
        }
        size="sm"
      >
        {pending ? "Recording…" : "Record SAVE decision"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/**
 * Document uploads after a decision (decision M-11). They close when SAVE
 * records its decision; a reviewer who needs more reopens them, with a reason.
 * What was reviewed for the earlier decision stays exactly as it was.
 */
export function EvidenceCollectionControls({
  applicationId,
  reopenedAt,
}: {
  applicationId: string;
  reopenedAt: string | null;
}) {
  const { error, pending, run } = useAction();
  const [reason, setReason] = useState("");
  const reopening = reopenedAt === null;

  return (
    <div data-evidence-collection={reopening ? "closed" : "open"}>
      {reopening ? (
        <Callout title="Document uploads are closed" tone="ink">
          They closed when SAVE recorded its decision. Reopening lets the
          ministry add documents. It withdraws the Brief&rsquo;s approval and
          takes a published Brief down until it is approved again.
        </Callout>
      ) : (
        <Callout title="Evidence collection is open again" tone="clay">
          Since {formatDate(reopenedAt)} the ministry can add documents. The
          Brief cannot be published until a new decision is recorded or
          collection is closed, and it is approved again. Recording a new
          decision closes uploads.
        </Callout>
      )}
      <div className="mt-3">
        <Field
          help={REASON_HELP}
          label={
            reopening
              ? "Reason for reopening evidence collection"
              : "Reason for closing evidence collection"
          }
          required
        >
          <Textarea
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            value={reason}
          />
        </Field>
      </div>
      <Btn
        className="mt-3"
        disabled={pending || !isReason(reason)}
        onClick={async () => {
          const ok = await run(
            () =>
              postJson(`/api/applications/${applicationId}/evidence`, {
                open: reopening,
                reason,
              }),
            "Unable to change evidence collection.",
          );
          if (ok) setReason("");
        }}
        size="sm"
        variant="secondary"
      >
        {pending
          ? "Saving…"
          : reopening
            ? "Reopen evidence collection"
            : "Close evidence collection"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/**
 * Something SAVE has learned may change its assessment (decision M-5). Unlike
 * the twelve-month review this cannot wait: the Brief comes down at once.
 */
export function MaterialChangeControls({
  applicationId,
  published,
}: {
  applicationId: string;
  published: boolean;
}) {
  const { error, pending, run } = useAction();
  const [reason, setReason] = useState("");

  return (
    <div data-material-change="">
      <Callout title="Has something material changed?" tone="ink">
        Report it here if it could change SAVE&rsquo;s assessment, such as a new
        legal action, a change of leadership or a serious complaint. It
        withdraws the Brief&rsquo;s approval
        {published ? " and takes the Brief down at once" : ""}, and reopens the
        assessment until a second reviewer approves it again.
      </Callout>
      <div className="mt-3">
        <Field
          help={REASON_HELP}
          label="What changed, and how SAVE learned of it"
          required
        >
          <Textarea
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            value={reason}
          />
        </Field>
      </div>
      <Btn
        className="mt-3"
        disabled={pending || !isReason(reason)}
        onClick={() =>
          run(
            () =>
              postJson(`/api/applications/${applicationId}/material-change`, {
                reason,
              }),
            "Unable to report the material change.",
          )
        }
        size="sm"
        variant="danger"
      >
        {pending ? "Withdrawing…" : "Report change and withdraw the Brief"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

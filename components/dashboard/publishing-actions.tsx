"use client";

import { useState } from "react";

import {
  ErrorText,
  postJson,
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
} from "@/components/save/primitives";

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
  /** True when the signed-in reviewer wrote this brief. */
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
          You wrote this brief, so you cannot be its second reviewer.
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
 * F-5, F-7). The reviewer approves the document shown beside these controls:
 * its hash travels with the approval, so a Brief that changed meanwhile is
 * not approved. Each approval and send-back carries the reviewer's
 * conflict-of-interest declaration. Where the external checks show a
 * potential concern, the reviewer confirms it is addressed in Areas for donor
 * awareness (unchecked by default).
 */
export function BriefReviewControls({
  applicationId,
  approved,
  contentHash,
  hasConcern,
  hasCautions,
  isAuthor,
}: {
  applicationId: string;
  approved: boolean;
  contentHash: string;
  hasCautions: boolean;
  hasConcern: boolean;
  isAuthor: boolean;
}) {
  const { error, pending, run } = useAction();
  const [declaration, setDeclaration] =
    useState<DeclarationState>(EMPTY_DECLARATION);
  const [concernsAddressed, setConcernsAddressed] = useState(false);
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
      <Callout title="You wrote this Brief" tone="clay">
        You cannot be its second reviewer. Another reviewer approves it here.
      </Callout>
    );
  }

  return (
    <div className="space-y-4">
      <DeclarationFields
        onChange={setDeclaration}
        role="second_reviewer"
        value={declaration}
      />

      {hasConcern ? (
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
              onChange={(event) => setConcernsAddressed(event.target.checked)}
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
            (hasConcern && (!concernsAddressed || !hasCautions))
          }
          onClick={() =>
            run(
              () =>
                postJson("/api/brief/approve", {
                  application_id: applicationId,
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
 * reasoning belongs in a reviewer note.
 */
export function DecisionControls({
  applicationId,
  briefApproved,
  decision,
  decisionActorEmail,
  decisionDate,
  decisionNotes,
}: {
  applicationId: string;
  briefApproved: boolean;
  decision: string | null;
  decisionActorEmail: string | null;
  decisionDate: string | null;
  decisionNotes: string | null;
}) {
  const { error, pending, run } = useAction();
  const [choice, setChoice] = useState("approved");
  const [notes, setNotes] = useState("");
  const [declaration, setDeclaration] =
    useState<DeclarationState>(EMPTY_DECLARATION);

  if (decision) {
    return (
      <Callout
        title={`SAVE decision recorded: ${decision === "approved" ? "Approved" : "Declined"}`}
        tone={decision === "approved" ? "sage" : "clay"}
      >
        Recorded by {decisionActorEmail ?? "a SAVE administrator"}
        {decisionDate
          ? ` on ${new Date(decisionDate).toLocaleDateString()}`
          : ""}
        .{decisionNotes ? ` “${decisionNotes}”` : ""}
      </Callout>
    );
  }

  if (!briefApproved) {
    return (
      <Callout title="Not ready for a decision" tone="ink">
        SAVE records its formal decision once a second reviewer has approved the
        donor brief. The score does not decide this, and neither does the first
        reviewer&rsquo;s proposed recommendation.
      </Callout>
    );
  }

  return (
    <div>
      <Field label="SAVE decision" required>
        <Select
          onChange={(event) => setChoice(event.target.value)}
          value={choice}
        >
          <option value="approved">Approved</option>
          <option value="declined">Declined</option>
        </Select>
      </Field>
      <div className="mt-3">
        <Field
          help="The ministry reads this. Say what SAVE decided and why, in terms the ministry can act on. Internal reasoning belongs in a reviewer note."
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
          pending || !notes.trim() || !isDeclarationComplete(declaration)
        }
        onClick={() =>
          run(
            () =>
              postJson(`/api/applications/${applicationId}/decision`, {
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

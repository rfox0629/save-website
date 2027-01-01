"use client";

import { useState } from "react";

import {
  ErrorText,
  postJson,
  useAction,
} from "@/components/dashboard/workspace-actions";
import { Btn, Field, Textarea } from "@/components/save/primitives";

/**
 * Declares a conflict of interest at any time, without starting an action. It
 * cannot be undone, so it says what follows before it is sent.
 */
export function DeclareConflictForm({
  applicationId,
}: {
  applicationId: string;
}) {
  const { error, pending, run } = useAction();
  const [relationships, setRelationships] = useState("");

  return (
    <details>
      <summary className="save-focus-ring cursor-pointer text-caption font-semibold text-ink-700">
        Declare a conflict of interest
      </summary>
      <p className="mt-2 text-caption leading-relaxed text-ink-500">
        Use this if you have a tie to this ministry: as a founder, staff or
        board member, donor or relative, or through money. Its assessment then
        closes to you for good. If you have already worked on it, an approved
        Brief loses its approval.
      </p>
      <div className="mt-3">
        <Field label="Your relationship with this ministry" required>
          <Textarea
            maxLength={2000}
            onChange={(event) => setRelationships(event.target.value)}
            rows={3}
            value={relationships}
          />
        </Field>
      </div>
      <Btn
        className="mt-3"
        disabled={pending || !relationships.trim()}
        onClick={() =>
          run(
            () =>
              postJson(`/api/applications/${applicationId}/conflict`, {
                relationships,
              }),
            "Your declaration could not be recorded.",
          )
        }
        size="sm"
        variant="danger"
      >
        {pending ? "Recording…" : "Declare conflict and step aside"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </details>
  );
}

/** Taking a Brief away from donors stays open to staff with a conflict. */
export function ConflictWithdrawalControls({
  applicationId,
  isApproved,
  isPublished,
}: {
  applicationId: string;
  isApproved: boolean;
  isPublished: boolean;
}) {
  const { error, pending, run } = useAction();

  if (!isApproved && !isPublished) {
    return null;
  }

  return (
    <div className="mt-4 border-t border-hairline pt-4">
      <p className="text-caption leading-relaxed text-ink-500">
        {isPublished
          ? "Donors can read this ministry’s Brief. If your conflict affects it, withdraw its approval: it comes down at once."
          : "This ministry’s Brief is approved. If your conflict affects it, withdraw the approval."}
      </p>
      <Btn
        className="mt-3"
        disabled={pending}
        onClick={() =>
          run(
            () =>
              postJson("/api/brief/approve", {
                application_id: applicationId,
                approve: false,
                reason: "Withdrawn by a member of staff with a conflict.",
              }),
            "Unable to withdraw approval.",
          )
        }
        size="sm"
        variant="secondary"
      >
        {pending ? "Withdrawing…" : "Withdraw approval"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

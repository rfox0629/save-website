"use client";

import { useState } from "react";

import {
  ErrorText,
  isReason,
  postJson,
  useAction,
} from "@/components/dashboard/workspace-actions";
import {
  Btn,
  Field,
  Input,
  Select,
  Textarea,
} from "@/components/save/primitives";
import type { StaffAccount } from "@/lib/staff-accounts";

const REASON_HELP =
  "At least 10 characters. Kept in the history below with your name.";

const ROLE_OPTIONS = (
  <>
    <option value="reviewer">
      Reviewer: assesses ministries, writes and approves Briefs
    </option>
    <option value="admin">
      Administrator: also records formal decisions and manages staff
    </option>
  </>
);

export function InviteStaffForm() {
  const { error, pending, run } = useAction();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [sent, setSent] = useState<string | null>(null);

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        setSent(null);
        await run(async () => {
          const { resent } = await postJson<{ resent?: boolean }>(
            "/api/staff",
            { email, name, role },
          );

          setSent(
            resent
              ? `${email} was already invited. The email has been sent again; their name and role are unchanged.`
              : `Invitation sent to ${email}.`,
          );
          setName("");
          setEmail("");
          setRole("");
        }, "Unable to send the invitation.");
      }}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Full name" required>
          <Input
            onChange={(event) => setName(event.target.value)}
            value={name}
          />
        </Field>
        <Field label="Email" required>
          <Input
            onChange={(event) => setEmail(event.target.value)}
            type="email"
            value={email}
          />
        </Field>
      </div>
      <div className="mt-4">
        <Field label="Role" required>
          <Select
            onChange={(event) => setRole(event.target.value)}
            value={role}
          >
            <option value="">Choose a role</option>
            {ROLE_OPTIONS}
          </Select>
        </Field>
      </div>
      <Btn
        className="mt-4"
        disabled={pending || !name.trim() || !email.trim() || !role}
        type="submit"
      >
        {pending ? "Sending…" : "Send invitation"}
      </Btn>
      <ErrorText>{error}</ErrorText>
      {sent ? (
        <p className="mt-2 text-caption text-sage-700" role="status">
          {sent}
        </p>
      ) : null}
    </form>
  );
}

type Change =
  | "staff_deactivated"
  | "staff_mfa_reset_requested"
  | "staff_reactivated"
  | "staff_role_changed";

/** What an administrator can do to somebody else's account. */
export function StaffAccountActions({ account }: { account: StaffAccount }) {
  const { error, pending, run } = useAction();
  const [change, setChange] = useState<Change | "">("");
  const [reason, setReason] = useState("");
  const otherRole = account.role === "admin" ? "reviewer" : "admin";
  const { resetRequest } = account;

  async function save(body: Record<string, unknown>) {
    const saved = await run(
      () => postJson(`/api/staff/${account.id}`, body),
      "Unable to change this account.",
    );

    if (saved) {
      setChange("");
      setReason("");
    }
  }

  return (
    <div className="border-t border-hairline px-6 py-5">
      {resetRequest ? (
        <div className="mb-5" data-reset-request>
          <p className="text-sm text-ink-700">
            {resetRequest.isMine ? "You" : resetRequest.by} asked to reset this
            person&apos;s authenticators: “{resetRequest.reason}”
          </p>
          {resetRequest.isMine ? (
            <p className="mt-1 text-caption text-ink-500">
              Another administrator has to confirm it within a day.
            </p>
          ) : (
            <>
              <p className="mt-1 text-caption text-ink-500">
                Confirm only if you are sure it is really them who asked. It
                signs them out everywhere, and they set up a new authenticator
                at their next sign-in.
              </p>
              <Btn
                className="mt-2.5"
                disabled={pending}
                onClick={() => save({ change: "staff_mfa_reset" })}
                size="sm"
              >
                Confirm the reset
              </Btn>
            </>
          )}
        </div>
      ) : null}

      <Field label="Change this account">
        <Select
          onChange={(event) => setChange(event.target.value as Change | "")}
          value={change}
        >
          <option value="">Choose…</option>
          {account.deactivatedAt ? (
            <option value="staff_reactivated">Reactivate the account</option>
          ) : (
            <>
              <option value="staff_role_changed">
                Make them{" "}
                {otherRole === "admin" ? "an administrator" : "a reviewer"}
              </option>
              {account.authenticators > 0 ? (
                <option value="staff_mfa_reset_requested">
                  Reset a lost authenticator (needs two administrators)
                </option>
              ) : null}
              <option value="staff_deactivated">
                Deactivate the account, and sign them out everywhere
              </option>
            </>
          )}
        </Select>
      </Field>

      {change ? (
        <div className="mt-4">
          <Field
            help={
              change === "staff_role_changed"
                ? `${REASON_HELP} They are signed out, and have the new role when they sign in again.`
                : REASON_HELP
            }
            label={
              change === "staff_mfa_reset_requested"
                ? "How you confirmed who they are"
                : "Reason"
            }
            required
          >
            <Textarea
              onChange={(event) => setReason(event.target.value)}
              placeholder={
                change === "staff_mfa_reset_requested"
                  ? "For example: called them on the number on file"
                  : undefined
              }
              rows={2}
              value={reason}
            />
          </Field>
          <Btn
            className="mt-3"
            disabled={pending || !isReason(reason)}
            onClick={() =>
              save({
                change,
                reason,
                role: change === "staff_role_changed" ? otherRole : null,
              })
            }
            size="sm"
            variant={change === "staff_deactivated" ? "danger" : "secondary"}
          >
            {pending ? "Saving…" : "Save the change"}
          </Btn>
        </div>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

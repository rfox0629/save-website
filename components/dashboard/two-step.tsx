"use client";

import Image from "next/image";
import { useState, useTransition, type FormEvent } from "react";

import {
  acknowledgeConfidentiality,
  confirmAuthenticator,
  removeAuthenticator,
  startAuthenticator,
  verifyCode,
  type AuthenticatorSetup,
} from "@/app/actions/staff-access";
import { ErrorText } from "@/components/dashboard/workspace-actions";
import { Btn, Field, Input } from "@/components/save/primitives";
import { CONFIDENTIALITY_RULES } from "@/lib/confidentiality";

/** Runs a server action. On success it redirects; otherwise it says why not. */
function useServerAction() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<{ error: string } | void>) {
    setError(null);
    startTransition(async () => {
      const result = await action();

      if (result?.error) {
        setError(result.error);
      }
    });
  }

  return { error, pending, run };
}

function onSubmit(action: () => void) {
  return (event: FormEvent) => {
    event.preventDefault();
    action();
  };
}

function CodeField({
  onChange,
  value,
}: {
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <Field label="6-digit code">
      <Input
        autoComplete="one-time-code"
        className="save-numeric max-w-[11rem] text-lg tracking-[0.2em]"
        inputMode="numeric"
        maxLength={7}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      />
    </Field>
  );
}

/** Adds an authenticator: name it, scan the code, and type one code back. */
export function AuthenticatorSetupForm({
  defaultName,
  next,
}: {
  defaultName: string;
  next: string;
}) {
  const { error, pending, run } = useServerAction();
  const [name, setName] = useState(defaultName);
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<AuthenticatorSetup | null>(null);

  if (!setup) {
    return (
      <form
        onSubmit={onSubmit(() =>
          run(async () => {
            const result = await startAuthenticator({ name });

            if ("error" in result) {
              return result;
            }

            setSetup(result);
          }),
        )}
      >
        <Field
          help="So you can tell your authenticators apart later."
          label="Name this authenticator"
        >
          <Input
            maxLength={40}
            onChange={(event) => setName(event.target.value)}
            value={name}
          />
        </Field>
        <Btn className="mt-4" disabled={pending || !name.trim()} type="submit">
          {pending ? "Preparing…" : "Show the code to scan"}
        </Btn>
        <ErrorText>{error}</ErrorText>
      </form>
    );
  }

  return (
    <form
      onSubmit={onSubmit(() =>
        run(() =>
          confirmAuthenticator({ code, factorId: setup.factorId, next }),
        ),
      )}
    >
      <p className="text-sm text-ink-700">
        In your authenticator app, add an account and scan this code.
      </p>
      <Image
        alt="Code to scan with your authenticator app"
        className="mt-3 rounded-md border border-hairline bg-white p-2"
        height={196}
        src={setup.qrCode}
        unoptimized
        width={196}
      />
      <p className="mt-3 text-caption text-ink-500">
        Can&apos;t scan it? Type this key into the app instead:
      </p>
      <p
        className="save-numeric mt-1 break-all text-sm font-semibold text-ink-800"
        data-setup-key
      >
        {setup.secret.replace(/(.{4})(?=.)/g, "$1 ")}
      </p>
      <p className="mb-3 mt-5 text-sm text-ink-700">
        Then enter the code the app shows for SAVE Standard.
      </p>
      <CodeField onChange={setCode} value={code} />
      <Btn className="mt-4" disabled={pending || !code.trim()} type="submit">
        {pending ? "Checking…" : "Turn it on"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

export function SignInCodeForm({ next }: { next: string }) {
  const { error, pending, run } = useServerAction();
  const [code, setCode] = useState("");

  return (
    <form onSubmit={onSubmit(() => run(() => verifyCode({ code, next })))}>
      <CodeField onChange={setCode} value={code} />
      <Btn className="mt-4" disabled={pending || !code.trim()} type="submit">
        {pending ? "Checking…" : "Continue"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

export function ConfidentialityForm({
  needsName,
  next,
}: {
  needsName: boolean;
  next: string;
}) {
  const { error, pending, run } = useServerAction();
  const [accepted, setAccepted] = useState(false);
  const [name, setName] = useState("");

  return (
    <form
      onSubmit={onSubmit(() =>
        run(() =>
          acknowledgeConfidentiality({ accepted, displayName: name, next }),
        ),
      )}
    >
      <ul className="list-disc space-y-2.5 pl-5 text-sm leading-relaxed text-ink-700">
        {CONFIDENTIALITY_RULES.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>

      {needsName ? (
        <div className="mt-5">
          <Field
            help="It goes on everything you record, approve or decide, permanently."
            label="Your full name"
            required
          >
            <Input
              autoComplete="name"
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              value={name}
            />
          </Field>
        </div>
      ) : null}

      <label className="mt-5 flex items-start gap-2.5 text-sm font-medium text-ink-800">
        <input
          checked={accepted}
          className="mt-0.5 h-4 w-4"
          onChange={(event) => setAccepted(event.target.checked)}
          type="checkbox"
        />
        I have read these rules and I will follow them.
      </label>

      <Btn
        className="mt-4"
        disabled={pending || !accepted || (needsName && !name.trim())}
        type="submit"
      >
        {pending ? "Saving…" : "Accept and continue"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

export function RemoveAuthenticatorButton({
  factorId,
  name,
}: {
  factorId: string;
  name: string;
}) {
  const { error, pending, run } = useServerAction();

  return (
    <div>
      <Btn
        aria-label={`Remove ${name}`}
        disabled={pending}
        onClick={() => run(() => removeAuthenticator({ factorId }))}
        size="sm"
        variant="danger"
      >
        {pending ? "Removing…" : "Remove"}
      </Btn>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

"use client";

import { useId } from "react";

import { Field, Textarea } from "@/components/save/primitives";
import {
  DECLARATION_CONFLICT,
  DECLARATION_INTRO,
  DECLARATION_NO_CONFLICT,
  DECLARATION_RELATIONSHIPS_LABEL,
  DECLARATION_ROLE_LABEL,
  toDeclarationPayload,
  type DeclarationRole,
} from "@/lib/declaration-shared";

export type DeclarationState = {
  answer: "conflict" | "no_conflict" | null;
  relationships: string;
};

export const EMPTY_DECLARATION: DeclarationState = {
  answer: null,
  relationships: "",
};

export function isDeclarationComplete(state: DeclarationState) {
  return state.relationships.trim().length > 0 && state.answer !== null;
}

export function declarationPayload(state: DeclarationState) {
  return toDeclarationPayload(state.relationships, state.answer);
}

/**
 * The conflict-of-interest declaration. Nothing is pre-selected: the person
 * writes their relationships (or "None") and chooses one answer themselves.
 */
export function DeclarationFields({
  onChange,
  role,
  value,
}: {
  onChange: (next: DeclarationState) => void;
  role: DeclarationRole;
  value: DeclarationState;
}) {
  const name = useId();

  return (
    <fieldset
      className="space-y-3 rounded-md border border-hairline bg-surface-sunken px-4 py-3.5"
      data-declaration={role}
    >
      <legend className="px-1 text-caption font-semibold text-ink-900">
        Conflict-of-interest declaration ({DECLARATION_ROLE_LABEL[role]})
      </legend>
      <p className="text-caption leading-relaxed text-ink-600">
        {DECLARATION_INTRO}
      </p>
      <Field label={DECLARATION_RELATIONSHIPS_LABEL} required>
        <Textarea
          name={`${name}-relationships`}
          onChange={(event) =>
            onChange({ ...value, relationships: event.target.value })
          }
          rows={2}
          value={value.relationships}
        />
      </Field>
      <div className="space-y-2 text-sm text-ink-800">
        <label className="flex items-start gap-2.5">
          <input
            checked={value.answer === "no_conflict"}
            className="save-focus-ring mt-1"
            name={`${name}-answer`}
            onChange={() => onChange({ ...value, answer: "no_conflict" })}
            type="radio"
            value="no_conflict"
          />
          <span>{DECLARATION_NO_CONFLICT}</span>
        </label>
        <label className="flex items-start gap-2.5">
          <input
            checked={value.answer === "conflict"}
            className="save-focus-ring mt-1"
            name={`${name}-answer`}
            onChange={() => onChange({ ...value, answer: "conflict" })}
            type="radio"
            value="conflict"
          />
          <span>{DECLARATION_CONFLICT}</span>
        </label>
      </div>
    </fieldset>
  );
}

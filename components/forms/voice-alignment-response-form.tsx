"use client";

import { useState, useTransition } from "react";

type VoiceAlignmentResponseFormProps = {
  requestType: "external" | "internal";
  respondentEmail: string;
  respondentName: string;
  token: string;
};

type RecommendationOption = "No" | "With some caution" | "Yes";

function Field({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}) {
  return (
    <label className="space-y-2 text-sm font-medium text-[#1A4480]">
      <span>{label}</span>
      {children}
    </label>
  );
}

function SectionHeading({
  eyebrow,
  title,
}: {
  eyebrow: string;
  title: string;
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#7088A5]">
        {eyebrow}
      </p>
      <h2 className="mt-2 text-xl font-semibold text-[#1A4480]">{title}</h2>
    </div>
  );
}

/**
 * A question answered by choosing one option. The question is the group's
 * legend and each option is labelled by its own text. (The options used to
 * sit inside the question's <label>, which gave them no name of their own.)
 */
function ChoiceField<Option extends string>({
  inline = false,
  label,
  name,
  onChange,
  options,
  value,
}: {
  /** Short options, such as Yes and No, side by side. */
  inline?: boolean;
  label: string;
  name: string;
  onChange: (value: Option) => void;
  options: readonly Option[];
  value: string;
}) {
  return (
    <fieldset className="space-y-2 text-sm font-medium text-[#1A4480]">
      <legend className="mb-2">{label}</legend>
      <div
        className={
          inline
            ? "grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-3"
            : "grid gap-3"
        }
      >
        {options.map((option) => {
          const checked = value === option;

          return (
            <label
              className={`flex cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 text-sm transition ${
                checked
                  ? "border-[#B8D2EE] bg-[#F0F5FB] text-[#1A4480]"
                  : "border-[#D8D1C3] bg-[#FFFDF8] text-[#4F6357]"
              }`}
              key={option}
            >
              <input
                checked={checked}
                className="h-4 w-4 border-[#CBBFA9] text-[#1A4480]"
                name={name}
                onChange={() => onChange(option)}
                type="radio"
              />
              <span>{option}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function VoiceAlignmentResponseForm({
  requestType,
  respondentEmail,
  respondentName,
  token,
}: VoiceAlignmentResponseFormProps) {
  const [isPending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [form, setForm] = useState({
    additionalComments: "",
    boardOversightExplanation: "",
    boardOversightRating: null as number | null,
    concerns: "",
    concernsInconsistencies: "",
    growthAreas: "",
    internalCulture: "",
    isBoardMember: null as boolean | null,
    leaderCharacter: "",
    orgLeaderDescription: "",
    orgStrengths: "",
    positiveObservations: "",
    relationship: "",
    respondentEmail,
    respondentName,
    supportRecommendation: "" as RecommendationOption | "",
    trustRecommendation: "" as RecommendationOption | "",
    yearsContextKnown: "",
  });

  function update<K extends keyof typeof form>(
    key: K,
    value: (typeof form)[K],
  ) {
    setForm((current) => ({
      ...current,
      [key]: value,
    }));
  }

  async function submit() {
    setFormError(null);

    startTransition(async () => {
      const response = await fetch(`/api/voice-alignment/${token}/response`, {
        body: JSON.stringify(form),
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
      });
      const result = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setFormError(result.error ?? "Unable to submit feedback.");
        return;
      }

      setSubmitted(true);
    });
  }

  if (submitted) {
    return (
      <section className="rounded-[32px] border border-[#D8E5F6] bg-white px-8 py-10 shadow-[0_20px_60px_rgba(26,68,128,0.07)]">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#7088A5]">
          Thank You
        </p>
        <h2
          className="mt-4 text-3xl leading-tight text-[#1A4480]"
          style={{ fontFamily: "var(--font-public-serif)" }}
        >
          Thank you for sharing your perspective.
        </h2>
        <p className="mt-4 max-w-2xl text-base leading-8 text-[#3D5576]">
          Your input contributes to a deeper understanding of this organization
          and helps ensure integrity, alignment, and trust.
        </p>
        <p className="mt-3 text-base leading-8 text-[#3D5576]">
          Thank you for your time.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-[32px] border border-[#D8D1C3] bg-white p-8 shadow-[0_20px_60px_rgba(26,68,128,0.07)]">
      <header className="border-b border-[#E8E0D2] pb-6">
        <h1
          className="text-3xl leading-tight text-[#1A4480]"
          style={{ fontFamily: "var(--font-public-serif)" }}
        >
          Share Your Perspective
        </h1>
        <p className="mt-3 max-w-2xl text-base leading-8 text-[#4F6357]">
          Your input helps us understand how this organization is experienced
          both internally and externally.
        </p>
        <div className="mt-5 rounded-[24px] border border-[#E3DCCF] bg-[#FCFAF5] px-5 py-4">
          <p className="text-sm leading-7 text-[#475A4F]">
            Your responses are confidential and will be used to identify
            patterns and themes. Individual responses are not published or
            attribute feedback to specific individuals.
          </p>
        </div>
      </header>

      <div className="mt-8 space-y-8">
        <section className="space-y-5">
          <SectionHeading eyebrow="About You" title="A little context" />
          <div className="grid gap-5 md:grid-cols-2">
            <Field label="Your name">
              <input
                className="w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                onChange={(event) =>
                  update("respondentName", event.target.value)
                }
                type="text"
                value={form.respondentName}
              />
            </Field>

            <Field
              label={
                requestType === "internal"
                  ? "Your role or relationship to the organization"
                  : "Your relationship to the organization"
              }
            >
              <input
                className="w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                onChange={(event) => update("relationship", event.target.value)}
                type="text"
                value={form.relationship}
              />
            </Field>

            <Field
              label={
                requestType === "internal"
                  ? "How long you’ve been involved"
                  : "How long you’ve known or observed them"
              }
            >
              <input
                className="w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                onChange={(event) =>
                  update("yearsContextKnown", event.target.value)
                }
                type="text"
                value={form.yearsContextKnown}
              />
            </Field>

            {requestType === "internal" ? (
              <ChoiceField
                inline
                label="Do you serve on the organization’s board?"
                name="isBoardMember"
                onChange={(value) => update("isBoardMember", value === "Yes")}
                options={["Yes", "No"]}
                value={
                  form.isBoardMember === null
                    ? ""
                    : form.isBoardMember
                      ? "Yes"
                      : "No"
                }
              />
            ) : null}
          </div>
        </section>

        <section className="space-y-5">
          <SectionHeading eyebrow="Questions" title="Your perspective" />

          {requestType === "internal" ? (
            <div className="grid gap-5">
              <Field label="How would you describe the leader’s character?">
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                  onChange={(event) =>
                    update("leaderCharacter", event.target.value)
                  }
                  value={form.leaderCharacter}
                />
              </Field>
              <Field label="What does this organization do especially well?">
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                  onChange={(event) =>
                    update("orgStrengths", event.target.value)
                  }
                  value={form.orgStrengths}
                />
              </Field>
              <Field label="Where do you see opportunities for growth?">
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                  onChange={(event) =>
                    update("growthAreas", event.target.value)
                  }
                  value={form.growthAreas}
                />
              </Field>
              <Field label="How would you describe the internal culture?">
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                  onChange={(event) =>
                    update("internalCulture", event.target.value)
                  }
                  value={form.internalCulture}
                />
              </Field>
              <ChoiceField
                label="Would you trust this leader with greater responsibility?"
                name="trustRecommendation"
                onChange={(value) => update("trustRecommendation", value)}
                options={["Yes", "With some caution", "No"]}
                value={form.trustRecommendation}
              />
              {form.isBoardMember ? (
                <div className="space-y-5 rounded-[24px] border border-[#E3DCCF] bg-[#FCFAF5] px-5 py-5">
                  <p className="text-sm leading-7 text-[#475A4F]">
                    As a board member: SAVE asks the organization&apos;s
                    leadership a similar question, and reviewers compare the
                    answers. A difference is something to talk about, not a mark
                    against anyone. SAVE does not share your answer with the
                    organization or its leaders, and shows it only to reviewers
                    who have declared no conflict of interest.
                  </p>
                  <ChoiceField
                    inline
                    label="Do you feel empowered to challenge leadership, raise concerns and exercise oversight? (1 = not at all, 5 = fully)"
                    name="boardOversightRating"
                    onChange={(value) =>
                      update("boardOversightRating", Number(value))
                    }
                    options={["1", "2", "3", "4", "5"]}
                    value={form.boardOversightRating?.toString() ?? ""}
                  />
                  <Field label="Please explain your rating.">
                    <textarea
                      className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                      maxLength={1200}
                      onChange={(event) =>
                        update("boardOversightExplanation", event.target.value)
                      }
                      value={form.boardOversightExplanation}
                    />
                  </Field>
                </div>
              ) : null}
              <Field label="Is there anything else you believe should be considered?">
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                  onChange={(event) => update("concerns", event.target.value)}
                  value={form.concerns}
                />
              </Field>
            </div>
          ) : (
            <div className="grid gap-5">
              <Field label="How would you describe this organization or its leadership?">
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                  onChange={(event) =>
                    update("orgLeaderDescription", event.target.value)
                  }
                  value={form.orgLeaderDescription}
                />
              </Field>
              <Field label="What stands out most positively?">
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                  onChange={(event) =>
                    update("positiveObservations", event.target.value)
                  }
                  value={form.positiveObservations}
                />
              </Field>
              <Field label="Have you observed any concerns or inconsistencies?">
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                  onChange={(event) =>
                    update("concernsInconsistencies", event.target.value)
                  }
                  value={form.concernsInconsistencies}
                />
              </Field>
              <ChoiceField
                label="Would you recommend this organization for support?"
                name="supportRecommendation"
                onChange={(value) => update("supportRecommendation", value)}
                options={["Yes", "With some caution", "No"]}
                value={form.supportRecommendation}
              />
              <Field label="Anything else you’d like to share?">
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480]"
                  onChange={(event) =>
                    update("additionalComments", event.target.value)
                  }
                  value={form.additionalComments}
                />
              </Field>
            </div>
          )}
        </section>
      </div>

      {formError ? (
        <div className="mt-6 rounded-2xl border border-[#E6D4A7] bg-[#FFF8E8] px-4 py-3 text-sm text-[#6C5A2F]">
          {formError}
        </div>
      ) : null}

      <button
        className="mt-8 w-full rounded-2xl bg-[#1A4480] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#2A5FA0] disabled:cursor-not-allowed disabled:opacity-70"
        disabled={isPending}
        onClick={() => void submit()}
        type="button"
      >
        {isPending ? "Submitting..." : "Share Your Perspective"}
      </button>
    </section>
  );
}

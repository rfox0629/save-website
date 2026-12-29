"use client";

import {
  forwardRef,
  useMemo,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { useForm, type FieldPath, type FieldValues } from "react-hook-form";
import { toast } from "sonner";

import { saveInquiryDraft, submitInquiry } from "@/app/actions/inquiry";
import { useClearErrorOnChange } from "@/components/forms/use-clear-error-on-change";
import {
  MinistryNav,
  type MinistryNavPreview,
} from "@/components/portal/ministry-nav";
import { mergeFormDefaults, toActionableMessage } from "@/lib/form-defaults";
import {
  ANNUAL_REVENUE_RANGE_OPTIONS,
  AUDIT_LEVEL_OPTIONS,
  BAPTISM_POSITION_OPTIONS,
  BOARD_COMPENSATED_OPTIONS,
  COUNTRY_OPTIONS,
  DENOMINATION_OPTIONS,
  ENTITY_TYPES,
  ANNUAL_INTERACTIONS_HELP,
  ANNUAL_INTERACTIONS_LABEL,
  ANNUAL_REACH_HELP,
  ANNUAL_REACH_LABEL,
  FILES_990_HELP,
  FILES_990_OPTIONS,
  HAS_REFERENCES_HELP,
  HAS_REFERENCES_LABEL,
  FUNDING_SOURCE_OPTIONS,
  GEOGRAPHIC_SCOPE_OPTIONS,
  GOSPEL_CLARITY_OPTIONS,
  ORDINATION_STATUS_OPTIONS,
  PRIMARY_FOCUS_OPTIONS,
  REFERRAL_SOURCE_OPTIONS,
  REFERRAL_SOURCE_OTHER,
  REFERRAL_SOURCE_OTHER_MAX_LENGTH,
  SCRIPTURE_POSITION_OPTIONS,
  THEOLOGICAL_EDUCATION_OPTIONS,
  US_STATES,
  inquiryDefaultValues,
  inquiryStepFields,
  inquiryStepSchemas,
  inquiryStepTitles,
  type InquiryFormValues,
} from "@/lib/inquiry";
import {
  RISK_DETAILS_LABEL,
  RISK_DETAILS_MAX_LENGTH,
  RISK_EARLIER_WORDING,
  RISK_HELP,
  RISK_QUESTIONS,
  riskAnswerIssues,
  type RiskField,
} from "@/lib/risk-disclosures";
import type { ViewMode } from "@/lib/view-mode-shared";

type InquiryFormProps = {
  applicationId: string | null;
  applicationStatus: string | null;
  canPreview: boolean;
  currentViewMode: ViewMode;
  /**
   * Risk questions answered only before they named a time period. Those answers
   * are never shown as answers to the five-year question.
   */
  earlierRiskAnswers?: RiskField[];
  initialValues: Partial<InquiryFormValues>;
  readOnly: boolean;
  /** Set inside a Platform Preview: navigation stays in the preview. */
  previewNav?: MinistryNavPreview;
  /**
   * The read-only heading, for a preview of an inquiry that is not submitted.
   * By default a read-only inquiry is described as submitted.
   */
  readOnlyHeading?: { body: string; title: string };
  submittedAt: string | null;
};

/** Field labels used to turn type errors into something a ministry can act on. */
const FIELD_LABELS: Partial<Record<keyof InquiryFormValues, string>> = {
  ein: "EIN",
  financial_investigation_details: "Financial investigation explanation",
  key_metric: "Key metric",
  lead_name: "Lead name",
  legal_action_details: "Legal action explanation",
  legal_name: "Legal name",
  licensing_body: "Licensing body",
  moral_failure_details: "Moral failure explanation",
  ordaining_body: "Ordaining body",
  referral_source_other: "Other — please describe",
  year_founded: "Year founded",
};

// Partial on purpose: unanswered questions start empty, not pre-selected.
function mergeDefaults(
  initialValues: Partial<InquiryFormValues>,
): Partial<InquiryFormValues> {
  return mergeFormDefaults(inquiryDefaultValues, initialValues);
}

function FieldError({ message }: { message?: string }) {
  if (!message) {
    return null;
  }

  return <p className="text-sm text-[#9B2C2C]">{message}</p>;
}

// forwardRef is required: react-hook-form's `register()` passes a ref, and a
// plain function component silently drops it, leaving every registered field
// unable to receive its value.
const TextInput = forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & {
    readOnly?: boolean;
  }
>(function TextInput({ readOnly = false, ...props }, ref) {
  return (
    <input
      {...props}
      ref={ref}
      readOnly={readOnly}
      className={`w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480] outline-none transition placeholder:text-[#7088A5] focus:border-[#1A4480] focus:ring-2 focus:ring-[#1A4480]/10 ${readOnly ? "cursor-not-allowed bg-[#F4EFE4] text-[#7088A5]" : ""} ${props.className ?? ""}`}
    />
  );
});

const TextArea = forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
    readOnly?: boolean;
  }
>(function TextArea({ readOnly = false, ...props }, ref) {
  return (
    <textarea
      {...props}
      ref={ref}
      readOnly={readOnly}
      className={`min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480] outline-none transition placeholder:text-[#7088A5] focus:border-[#1A4480] focus:ring-2 focus:ring-[#1A4480]/10 ${readOnly ? "cursor-not-allowed bg-[#F4EFE4] text-[#7088A5]" : ""} ${props.className ?? ""}`}
    />
  );
});

const SelectInput = forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(function SelectInput({ children, disabled = false, ...props }, ref) {
  return (
    <select
      {...props}
      ref={ref}
      disabled={disabled}
      className={`w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480] outline-none transition focus:border-[#1A4480] focus:ring-2 focus:ring-[#1A4480]/10 ${disabled ? "cursor-not-allowed bg-[#F4EFE4] text-[#7088A5]" : ""} ${props.className ?? ""}`}
    >
      {/* Nothing is pre-selected: the ministry chooses every answer. */}
      <option value="">Select…</option>
      {children}
    </select>
  );
});

function StepHeader({ currentStep }: { currentStep: number }) {
  const progress = ((currentStep + 1) / inquiryStepTitles.length) * 100;

  return (
    <div className="rounded-[28px] border border-[#D8D1C3] bg-white px-6 py-5 shadow-[0_18px_40px_rgba(26,68,128,0.06)]">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <p className="text-sm font-semibold uppercase tracking-[0.3em] text-[#7088A5]">
          Step {currentStep + 1} of 6. {inquiryStepTitles[currentStep]}
        </p>
        <p className="text-sm text-[#7088A5]">
          Draft saves on every Next click
        </p>
      </div>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#E8E0D3]">
        <div
          className="h-full rounded-full bg-[#1A4480] transition-all duration-300"
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}

function SectionTitle({ body, title }: { body: string; title: string }) {
  return (
    <div>
      <p className="text-sm font-semibold uppercase tracking-[0.3em] text-[#7088A5]">
        Current Section
      </p>
      <h1
        className="mt-4 text-4xl leading-tight text-[#1A4480]"
        style={{ fontFamily: "var(--font-auth-serif)" }}
      >
        {title}
      </h1>
      <p className="mt-4 text-base leading-8 text-[#4F6357]">{body}</p>
    </div>
  );
}

function CheckboxCard({
  checked,
  disabled = false,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <label
      className={`flex items-center gap-3 rounded-2xl border border-[#D8D1C3] px-4 py-3 text-sm text-[#1A4480] ${
        disabled ? "bg-[#F4EFE4] text-[#7088A5]" : "bg-[#FFFDF8]"
      }`}
    >
      <input
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
        type="checkbox"
      />
      <span>{label}</span>
    </label>
  );
}

function RadioGroup({
  disabled = false,
  labels = ["No", "Yes"],
  onChange,
  value,
}: {
  disabled?: boolean;
  labels?: [string, string];
  onChange: (value: boolean) => void;
  value?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] p-1">
      {[false, true].map((option, index) => (
        <button
          className={`rounded-[14px] px-4 py-2 text-sm font-semibold transition ${
            value === option
              ? "bg-[#1A4480] text-white"
              : "text-[#7088A5] hover:bg-[#F4EFE4]"
          } ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
          aria-pressed={value === option}
          disabled={disabled}
          key={String(option)}
          onClick={() => onChange(option)}
          type="button"
        >
          {labels[index]}
        </button>
      ))}
    </div>
  );
}

function pickStepValues<T extends FieldValues>(
  values: T,
  fields: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const field of fields) {
    result[field] = values[field as keyof T];
  }

  return result;
}

function ReadOnlyBanner({ submittedAt }: { submittedAt: string | null }) {
  if (!submittedAt) {
    return null;
  }

  return (
    <div className="rounded-[28px] border border-[#C9BA98] bg-[#FFF8E8] px-6 py-5 text-[#1A4480]">
      <p className="text-sm font-semibold uppercase tracking-[0.25em] text-[#9A7A2D]">
        Submitted
      </p>
      <p className="mt-2 text-base leading-7">
        Submitted on {new Date(submittedAt).toLocaleDateString()}. This inquiry
        is now read-only while review is completed.
      </p>
    </div>
  );
}

export function InquiryForm({
  applicationId: initialApplicationId,
  canPreview,
  currentViewMode,
  earlierRiskAnswers = [],
  initialValues,
  previewNav,
  readOnly,
  readOnlyHeading,
  submittedAt,
}: InquiryFormProps) {
  const [applicationId, setApplicationId] = useState<string | null>(
    initialApplicationId,
  );
  const [currentStep, setCurrentStep] = useState(0);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [confirmationVisible, setConfirmationVisible] = useState(false);
  const [isPending, startTransition] = useTransition();

  const form = useForm<InquiryFormValues>({
    defaultValues: mergeDefaults(initialValues),
  });
  useClearErrorOnChange(form);

  const ordinationStatus = form.watch("ordination_status");
  const doctrinalStatementPublic = form.watch("doctrinal_statement_public");
  const geographicScope = form.watch("geographic_scope");
  const referralSource = form.watch("referral_source");

  const validateStep = async () => {
    const fields = inquiryStepFields[currentStep];
    const values = form.getValues();
    const schema = inquiryStepSchemas[currentStep];
    const stepValues = pickStepValues(values, fields);

    fields.forEach((field) =>
      form.clearErrors(field as FieldPath<InquiryFormValues>),
    );

    const result = schema.safeParse(stepValues);
    // The schema reports a Yes without its explanation only once every other
    // answer is in; read separately, it is shown together with the rest.
    const unexplained = riskAnswerIssues(stepValues, { required: false });

    if (result.success && unexplained.length === 0) {
      return true;
    }

    unexplained.forEach(({ field, message }) => {
      form.setError(field as FieldPath<InquiryFormValues>, {
        message,
        type: "manual",
      });
    });

    result.error?.issues.forEach((issue) => {
      const path = issue.path[0];

      if (typeof path === "string") {
        form.setError(path as FieldPath<InquiryFormValues>, {
          message: toActionableMessage(
            issue.message,
            FIELD_LABELS[path as keyof InquiryFormValues],
          ),
          type: "manual",
        });
      }
    });

    return false;
  };

  const handleNext = () => {
    startTransition(async () => {
      setGlobalError(null);
      const isValid = await validateStep();

      if (!isValid) {
        return;
      }

      const result = await saveInquiryDraft(form.getValues(), applicationId);

      if (result.error) {
        setGlobalError(result.error);
        toast.error(result.error);
        return;
      }

      if (result.applicationId) {
        setApplicationId(result.applicationId);
      }

      toast.success("Inquiry draft saved.");

      setCurrentStep((step) =>
        Math.min(step + 1, inquiryStepTitles.length - 1),
      );
    });
  };

  // Not form.handleSubmit: this form has no resolver and sets its errors by
  // hand with setError. react-hook-form would treat an error left over from an
  // earlier attempt as still current and silently never call the submit
  // callback again, so a ministry that fixed a mistake could not submit until
  // it reloaded the page. validateStep clears and re-checks the current step.
  const handleSubmit = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const values = form.getValues();

    startTransition(async () => {
      setGlobalError(null);

      const isValid = await validateStep();

      if (!isValid) {
        return;
      }

      const result = await submitInquiry(values, applicationId);

      if (result.error) {
        setGlobalError(result.error);
        toast.error(result.error);
        return;
      }

      toast.success("Inquiry submitted successfully.");
      setConfirmationVisible(true);
    });
  };

  const introBody = useMemo(() => {
    if (readOnly && readOnlyHeading) {
      return readOnlyHeading.body;
    }

    if (readOnly) {
      return "Your submitted inquiry is shown below for reference. Editing is disabled while review is completed.";
    }

    return "Complete each section carefully. Every move to the next step saves your draft automatically.";
  }, [readOnly, readOnlyHeading]);

  if (confirmationVisible) {
    return (
      <main className="min-h-screen bg-[#F9F6F0] px-6 py-10">
        <div className="mx-auto max-w-6xl space-y-8">
          <MinistryNav
            active="inquiry"
            canPreview={canPreview}
            currentViewMode={currentViewMode}
            preview={previewNav}
          />
          <div className="mx-auto max-w-3xl rounded-[32px] border border-[#D8D1C3] bg-white px-8 py-12 text-center shadow-[0_25px_80px_rgba(26,68,128,0.08)]">
            <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
              Inquiry Submitted
            </p>
            <h1
              className="mt-6 text-5xl leading-tight text-[#1A4480]"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              Your inquiry has been submitted.
            </h1>
            <p className="mt-6 text-lg leading-8 text-[#4F6357]">
              Review will be completed within 5 business days.
            </p>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-6 py-10 text-[#1A4480]">
      <div className="mx-auto max-w-6xl space-y-8">
        <MinistryNav
          active="inquiry"
          canPreview={canPreview}
          currentViewMode={currentViewMode}
          preview={previewNav}
        />
        <ReadOnlyBanner submittedAt={submittedAt} />
        {!readOnly ? <StepHeader currentStep={currentStep} /> : null}

        <section className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
          <aside className="rounded-[32px] border border-[#D8D1C3] bg-[linear-gradient(135deg,#FFFDF8_0%,#F4EFE4_100%)] p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)]">
            <SectionTitle
              body={introBody}
              title={
                readOnly
                  ? (readOnlyHeading?.title ?? "Inquiry Submitted")
                  : inquiryStepTitles[currentStep]
              }
            />

            <div className="mt-8 rounded-[24px] border border-[#D8D1C3] bg-white p-5 text-sm leading-7 text-[#4F6357]">
              <p className="font-semibold uppercase tracking-[0.25em] text-[#7088A5]">
                Review Notes
              </p>
              <p className="mt-3">
                SAVE reviews ministry leadership, theology, governance, and
                stewardship before advancing an application.
              </p>
            </div>
          </aside>

          <form
            className="rounded-[32px] border border-[#D8D1C3] bg-white p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)]"
            onSubmit={handleSubmit}
          >
            <div className="space-y-6">
              {(readOnly || currentStep === 0) && (
                <>
                  <div className="grid gap-5 md:grid-cols-2">
                    <div className="space-y-2 md:col-span-2">
                      <label className="text-sm font-medium">Legal Name</label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("legal_name")}
                      />
                      <FieldError
                        message={form.formState.errors.legal_name?.message}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-sm font-medium">DBA Name</label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("dba_name")}
                        placeholder="Optional"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-sm font-medium">EIN</label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("ein")}
                      />
                      <FieldError
                        message={form.formState.errors.ein?.message}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Year Founded
                      </label>
                      <TextInput
                        readOnly={readOnly}
                        type="number"
                        {...form.register("year_founded", {
                          valueAsNumber: true,
                        })}
                      />
                      <FieldError
                        message={form.formState.errors.year_founded?.message}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        State of Incorporation
                      </label>
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("state_of_incorporation")}
                      >
                        {US_STATES.map((state) => (
                          <option key={state} value={state}>
                            {state}
                          </option>
                        ))}
                      </SelectInput>
                      <FieldError
                        message={
                          form.formState.errors.state_of_incorporation?.message
                        }
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-sm font-medium">Entity Type</label>
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("entity_type")}
                      >
                        {ENTITY_TYPES.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </SelectInput>
                      <FieldError
                        message={form.formState.errors.entity_type?.message}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Geographic Scope
                      </label>
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("geographic_scope")}
                      >
                        {GEOGRAPHIC_SCOPE_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </SelectInput>
                      <FieldError
                        message={
                          form.formState.errors.geographic_scope?.message
                        }
                      />
                    </div>

                    <div className="space-y-2 md:col-span-2">
                      <label className="text-sm font-medium">Website URL</label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("website_url")}
                        placeholder="https://example.org"
                      />
                      <FieldError
                        message={form.formState.errors.website_url?.message}
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    <label className="text-sm font-medium">Primary Focus</label>
                    <div className="grid gap-3 md:grid-cols-2">
                      {PRIMARY_FOCUS_OPTIONS.map((option) => {
                        const current = form.watch("primary_focus");
                        const checked = current.includes(option);

                        return (
                          <CheckboxCard
                            checked={checked}
                            disabled={readOnly}
                            key={option}
                            label={option}
                            onToggle={() => {
                              if (readOnly) return;
                              form.setValue(
                                "primary_focus",
                                checked
                                  ? current.filter((value) => value !== option)
                                  : [...current, option],
                              );
                            }}
                          />
                        );
                      })}
                    </div>
                    <FieldError
                      message={
                        form.formState.errors.primary_focus?.message as string
                      }
                    />
                  </div>

                  {(readOnly ||
                    geographicScope === "International" ||
                    geographicScope === "Multi-national") && (
                    <div className="space-y-3">
                      <label className="text-sm font-medium">Countries</label>
                      <div className="grid gap-3 md:grid-cols-2">
                        {(
                          [
                            "United States",
                            "Canada",
                            "United Kingdom",
                            "Kenya",
                            "Nigeria",
                            "India",
                            "Philippines",
                            "Brazil",
                          ] as Array<(typeof COUNTRY_OPTIONS)[number]>
                        ).map((country) => {
                          const current = form.watch("countries");
                          const checked = current.includes(country);

                          return (
                            <CheckboxCard
                              checked={checked}
                              disabled={readOnly}
                              key={country}
                              label={country}
                              onToggle={() => {
                                if (readOnly) return;
                                form.setValue(
                                  "countries",
                                  checked
                                    ? current.filter(
                                        (value) => value !== country,
                                      )
                                    : [...current, country],
                                );
                              }}
                            />
                          );
                        })}
                      </div>
                      <FieldError
                        message={
                          form.formState.errors.countries?.message as string
                        }
                      />
                    </div>
                  )}
                </>
              )}

              {(readOnly || currentStep === 1) && (
                <>
                  <div className="grid gap-5 md:grid-cols-2">
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Lead Name</label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("lead_name")}
                      />
                      <FieldError
                        message={form.formState.errors.lead_name?.message}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Years in Role
                      </label>
                      <TextInput
                        readOnly={readOnly}
                        type="number"
                        {...form.register("years_in_role", {
                          valueAsNumber: true,
                        })}
                      />
                      <FieldError
                        message={form.formState.errors.years_in_role?.message}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Theological Education
                      </label>
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("theological_education")}
                      >
                        {THEOLOGICAL_EDUCATION_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </SelectInput>
                      <FieldError
                        message={
                          form.formState.errors.theological_education?.message
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Ordination Status
                      </label>
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("ordination_status")}
                      >
                        {ORDINATION_STATUS_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </SelectInput>
                      <FieldError
                        message={
                          form.formState.errors.ordination_status?.message
                        }
                      />
                    </div>
                    {(readOnly || ordinationStatus === "Licensed") && (
                      <div className="space-y-2 md:col-span-2">
                        <label className="text-sm font-medium">
                          Licensing Body
                        </label>
                        <TextInput
                          readOnly={readOnly}
                          {...form.register("licensing_body")}
                        />
                        <FieldError
                          message={
                            form.formState.errors.licensing_body?.message
                          }
                        />
                      </div>
                    )}
                    {(readOnly || ordinationStatus === "Ordained") && (
                      <div className="space-y-2 md:col-span-2">
                        <label className="text-sm font-medium">
                          Ordaining Body
                        </label>
                        <TextInput
                          readOnly={readOnly}
                          {...form.register("ordaining_body")}
                        />
                        <FieldError
                          message={
                            form.formState.errors.ordaining_body?.message
                          }
                        />
                      </div>
                    )}
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Board Size</label>
                      <TextInput
                        readOnly={readOnly}
                        type="number"
                        {...form.register("board_size", {
                          valueAsNumber: true,
                        })}
                      />
                      <FieldError
                        message={form.formState.errors.board_size?.message}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Board Compensation
                      </label>
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("board_compensated")}
                      >
                        {BOARD_COMPENSATED_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </SelectInput>
                      <FieldError
                        message={
                          form.formState.errors.board_compensated?.message
                        }
                      />
                    </div>
                  </div>
                </>
              )}

              {(readOnly || currentStep === 2) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Denomination</label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("denomination")}
                    >
                      {DENOMINATION_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                    <FieldError
                      message={form.formState.errors.denomination?.message}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Doctrinal Statement Public
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      labels={["No", "Yes"]}
                      onChange={(value) =>
                        form.setValue("doctrinal_statement_public", value)
                      }
                      value={form.watch("doctrinal_statement_public")}
                    />
                    <FieldError
                      message={
                        form.formState.errors.doctrinal_statement_public
                          ?.message
                      }
                    />
                  </div>
                  {(readOnly || doctrinalStatementPublic) && (
                    <div className="space-y-2 md:col-span-2">
                      <label className="text-sm font-medium">
                        Doctrinal Statement URL
                      </label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("doctrinal_statement_url")}
                        placeholder="https://example.org/statement-of-faith"
                      />
                      <FieldError
                        message={
                          form.formState.errors.doctrinal_statement_url?.message
                        }
                      />
                    </div>
                  )}
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Scripture Position
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("scripture_position")}
                    >
                      {SCRIPTURE_POSITION_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                    <FieldError
                      message={
                        form.formState.errors.scripture_position?.message
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Gospel Clarity
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("gospel_clarity")}
                    >
                      {GOSPEL_CLARITY_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                    <FieldError
                      message={form.formState.errors.gospel_clarity?.message}
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Baptism Position
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("baptism_position")}
                    >
                      {BAPTISM_POSITION_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                    <FieldError
                      message={form.formState.errors.baptism_position?.message}
                    />
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 3) && (
                <>
                  <div className="grid gap-5 md:grid-cols-2">
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Annual Revenue Range
                      </label>
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("annual_revenue_range")}
                      >
                        {ANNUAL_REVENUE_RANGE_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </SelectInput>
                      <FieldError
                        message={
                          form.formState.errors.annual_revenue_range?.message
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Files 990</label>
                      <p className="text-xs leading-5 text-[#7088A5]">
                        {FILES_990_HELP}
                      </p>
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("files_990")}
                      >
                        {FILES_990_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </SelectInput>
                      <FieldError
                        message={form.formState.errors.files_990?.message}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Audit Level</label>
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("audit_level")}
                      >
                        {AUDIT_LEVEL_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </SelectInput>
                      <FieldError
                        message={form.formState.errors.audit_level?.message}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Board Approved Budget
                      </label>
                      <RadioGroup
                        disabled={readOnly}
                        labels={["No", "Yes"]}
                        onChange={(value) =>
                          form.setValue("board_approved_budget", value)
                        }
                        value={form.watch("board_approved_budget")}
                      />
                      <FieldError
                        message={
                          form.formState.errors.board_approved_budget?.message
                        }
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    <label className="text-sm font-medium">
                      Funding Sources
                    </label>
                    <div className="grid gap-3 md:grid-cols-2">
                      {FUNDING_SOURCE_OPTIONS.map((option) => {
                        const current = form.watch("funding_sources");
                        const checked = current.includes(option);

                        return (
                          <CheckboxCard
                            checked={checked}
                            disabled={readOnly}
                            key={option}
                            label={option}
                            onToggle={() => {
                              if (readOnly) return;
                              form.setValue(
                                "funding_sources",
                                checked
                                  ? current.filter((value) => value !== option)
                                  : [...current, option],
                              );
                            }}
                          />
                        );
                      })}
                    </div>
                    <FieldError
                      message={
                        form.formState.errors.funding_sources?.message as string
                      }
                    />
                  </div>
                </>
              )}

              {(readOnly || currentStep === 4) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      {ANNUAL_REACH_LABEL}
                    </label>
                    <p className="text-xs leading-5 text-[#7088A5]">
                      {ANNUAL_REACH_HELP}
                    </p>
                    <TextInput
                      readOnly={readOnly}
                      type="number"
                      {...form.register("annual_reach", {
                        valueAsNumber: true,
                      })}
                    />
                    <FieldError
                      message={form.formState.errors.annual_reach?.message}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      {ANNUAL_INTERACTIONS_LABEL}
                    </label>
                    <p className="text-xs leading-5 text-[#7088A5]">
                      {ANNUAL_INTERACTIONS_HELP}
                    </p>
                    <TextInput
                      readOnly={readOnly}
                      type="number"
                      {...form.register("annual_interactions", {
                        valueAsNumber: true,
                      })}
                    />
                    <FieldError
                      message={
                        form.formState.errors.annual_interactions?.message
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      {HAS_REFERENCES_LABEL}
                    </label>
                    <p className="text-xs leading-5 text-[#7088A5]">
                      {HAS_REFERENCES_HELP}
                    </p>
                    <RadioGroup
                      disabled={readOnly}
                      labels={["No", "Yes"]}
                      onChange={(value) =>
                        form.setValue("has_references", value)
                      }
                      value={form.watch("has_references")}
                    />
                    <FieldError
                      message={form.formState.errors.has_references?.message}
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">Key Metric</label>
                    <TextInput
                      maxLength={150}
                      readOnly={readOnly}
                      {...form.register("key_metric")}
                      placeholder="e.g. 320 people discipled annually"
                    />
                    <FieldError
                      message={form.formState.errors.key_metric?.message}
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Media Presence URL
                    </label>
                    <TextInput
                      readOnly={readOnly}
                      {...form.register("media_presence_url")}
                      placeholder="https://example.org/media"
                    />
                    <FieldError
                      message={
                        form.formState.errors.media_presence_url?.message
                      }
                    />
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 5) && (
                <div className="space-y-6">
                  {!readOnly ? (
                    <p className="text-sm leading-6 text-[#4F6357]">
                      {RISK_HELP}
                    </p>
                  ) : null}

                  {!readOnly && earlierRiskAnswers.length > 0 ? (
                    <div className="space-y-3 rounded-2xl border border-[#C9BA98] bg-[#FFF8E8] px-4 py-3 text-sm leading-6 text-[#1A4480]">
                      <p>
                        You answered these three questions before they named a
                        time period. Your answers are shown as you gave them;
                        change any that is not right for the last five years. If
                        you leave the box below unticked, the Complete
                        Application will ask you to confirm them.
                      </p>
                      <CheckboxCard
                        checked={Boolean(form.watch("risk_answers_confirmed"))}
                        label="These three answers are right for the last five years."
                        onToggle={() =>
                          form.setValue(
                            "risk_answers_confirmed",
                            !form.watch("risk_answers_confirmed"),
                          )
                        }
                      />
                    </div>
                  ) : null}

                  {RISK_QUESTIONS.map(
                    ({ detailsField, field, label, question }) => {
                      const earlier =
                        readOnly && earlierRiskAnswers.includes(field);

                      return (
                        <div className="space-y-2" key={field}>
                          <label className="text-sm font-medium">
                            {earlier
                              ? `${label} ${RISK_EARLIER_WORDING}`
                              : question}
                          </label>
                          <RadioGroup
                            disabled={readOnly}
                            labels={["No", "Yes"]}
                            onChange={(value) => form.setValue(field, value)}
                            value={form.watch(field)}
                          />
                          <FieldError
                            message={form.formState.errors[field]?.message}
                          />
                          {form.watch(field) &&
                          (!earlier || form.watch(detailsField)) ? (
                            <div className="space-y-2 pt-1">
                              <label
                                className="text-sm font-medium"
                                htmlFor={detailsField}
                              >
                                {RISK_DETAILS_LABEL}
                              </label>
                              <TextArea
                                id={detailsField}
                                maxLength={RISK_DETAILS_MAX_LENGTH}
                                readOnly={readOnly}
                                {...form.register(detailsField)}
                              />
                              <FieldError
                                message={
                                  form.formState.errors[detailsField]?.message
                                }
                              />
                            </div>
                          ) : null}
                        </div>
                      );
                    },
                  )}

                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Why are you seeking outside funding at this time?
                    </label>
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("funding_rationale")}
                    />
                    <FieldError
                      message={form.formState.errors.funding_rationale?.message}
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Referral Source
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("referral_source")}
                    >
                      {REFERRAL_SOURCE_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                    <FieldError
                      message={form.formState.errors.referral_source?.message}
                    />
                  </div>

                  {referralSource === REFERRAL_SOURCE_OTHER && (
                    <div className="space-y-2">
                      <label
                        className="text-sm font-medium"
                        htmlFor="referral_source_other"
                      >
                        Other — please describe
                      </label>
                      <TextInput
                        id="referral_source_other"
                        maxLength={REFERRAL_SOURCE_OTHER_MAX_LENGTH}
                        readOnly={readOnly}
                        {...form.register("referral_source_other")}
                      />
                      <FieldError
                        message={
                          form.formState.errors.referral_source_other?.message
                        }
                      />
                    </div>
                  )}

                  <div className="space-y-3">
                    <CheckboxCard
                      checked={form.watch("attestation_complete")}
                      disabled={readOnly}
                      label="All information provided is accurate and complete to the best of my knowledge."
                      onToggle={() =>
                        form.setValue(
                          "attestation_complete",
                          !form.watch("attestation_complete"),
                        )
                      }
                    />
                    <FieldError
                      message={
                        form.formState.errors.attestation_complete?.message
                      }
                    />

                    <CheckboxCard
                      checked={form.watch("attestation_research")}
                      disabled={readOnly}
                      label="I understand that SAVE will contact references and conduct independent research."
                      onToggle={() =>
                        form.setValue(
                          "attestation_research",
                          !form.watch("attestation_research"),
                        )
                      }
                    />
                    <FieldError
                      message={
                        form.formState.errors.attestation_research?.message
                      }
                    />
                  </div>
                </div>
              )}
            </div>

            {globalError ? (
              <p className="mt-6 text-sm text-[#9B2C2C]">{globalError}</p>
            ) : null}

            {!readOnly ? (
              <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[#E8E0D3] pt-6">
                <button
                  className="rounded-2xl border border-[#D8D1C3] px-5 py-3 text-sm font-semibold text-[#1A4480] transition hover:bg-[#F4EFE4]"
                  disabled={currentStep === 0 || isPending}
                  onClick={() =>
                    setCurrentStep((step) => Math.max(step - 1, 0))
                  }
                  type="button"
                >
                  Back
                </button>

                {currentStep < inquiryStepTitles.length - 1 ? (
                  <button
                    className="rounded-2xl bg-[#1A4480] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#2A5FA0] disabled:cursor-not-allowed disabled:opacity-70"
                    disabled={isPending}
                    onClick={handleNext}
                    type="button"
                  >
                    {isPending ? "Saving..." : "Next"}
                  </button>
                ) : (
                  <button
                    className="rounded-2xl bg-[#1A4480] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#2A5FA0] disabled:cursor-not-allowed disabled:opacity-70"
                    disabled={isPending}
                    type="submit"
                  >
                    {isPending ? "Submitting..." : "Submit Inquiry"}
                  </button>
                )}
              </div>
            ) : null}
          </form>
        </section>
      </div>
    </main>
  );
}

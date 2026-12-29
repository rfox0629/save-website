"use client";

import {
  forwardRef,
  useEffect,
  useMemo,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  FormProvider,
  useForm,
  useFormContext,
  type FieldPath,
  type UseFormReturn,
} from "react-hook-form";
import { toast } from "sonner";

import { saveVettingDraft, submitVetting } from "@/app/actions/vetting";
import { useClearErrorOnChange } from "@/components/forms/use-clear-error-on-change";
import {
  MinistryNav,
  type MinistryNavPreview,
} from "@/components/portal/ministry-nav";
import { mergeFormDefaults } from "@/lib/form-defaults";
import {
  DocumentUploadError,
  STORAGE_UPLOAD_OPTIONS,
  uploadVettingDocument,
} from "@/lib/vetting-documents";
import { createClient } from "@/lib/supabase/client";
import type { ViewMode } from "@/lib/view-mode-shared";
import {
  RISK_DETAILS_LABEL,
  RISK_DETAILS_MAX_LENGTH,
  RISK_HELP,
  RISK_QUESTIONS,
} from "@/lib/risk-disclosures";
import {
  doctrinalDepthSchema,
  ECFA_STATUS_OPTIONS,
  financialStewardshipSchema,
  governanceSchema,
  leadershipCharacterSchema,
  type VettingDocumentType,
  type VettingFieldError,
  validateVettingStep,
  vettingDefaultValues,
  vettingStepFields,
  vettingStepTitles,
  type VettingFormValues,
} from "@/lib/vetting";
import { localDate } from "@/lib/vetting-attestation";
import type { InquiryContext } from "@/lib/vetting-inquiry-context";

type UploadedDoc = {
  fileName: string;
  storagePath: string;
};

type VettingFormProps = {
  applicationId: string | null;
  applicationStatus: string | null;
  canPreview: boolean;
  currentViewMode: ViewMode;
  initialStep?: number;
  initialValues: Partial<VettingFormValues>;
  /** The ministry's own inquiry answers, shown for it to check and reuse. */
  inquiryContext: InquiryContext;
  organizationId: string | null;
  readOnly: boolean;
  /** Set inside a Platform Preview: navigation stays in the preview. */
  previewNav?: MinistryNavPreview;
  submittedAt: string | null;
  uploadedDocuments: Partial<Record<string, UploadedDoc>>;
};

type FileState = Partial<Record<VettingDocumentType, File | null>>;
type UploadingState = Partial<Record<VettingDocumentType, boolean>>;

const DOCUMENT_LABELS: Record<VettingDocumentType, string> = {
  audit_review: "Most recent audit or financial review",
  board_minutes: "Board meeting minutes (last 2 years)",
  budget: "Board-approved budget",
  bylaws: "Current bylaws",
  compensation_analysis:
    "Compensation analysis used to set the leader's pay (if you have one)",
  conflict_of_interest_policy: "Your conflict-of-interest policy",
  doctrinal_statement: "Doctrinal statement (if not publicly available)",
  form_990: "Most recent Form 990 (if applicable)",
  gift_acceptance_policy:
    "Gift acceptance policy, including non-cash gifts (if you have one)",
  strategic_plan: "Strategic or multi-year plan (if you have one)",
  third_party_evaluation: "The independent evaluation",
  whistleblower_policy: "Your whistleblower policy",
};

const CORE_DOCUMENTS = [
  "form_990",
  "audit_review",
  "budget",
  "bylaws",
  "board_minutes",
  "doctrinal_statement",
] as const satisfies readonly VettingDocumentType[];

/** Each document is asked for on the step whose answer it supports. */
const STEP_DOCUMENT_FIELDS: Record<number, readonly VettingDocumentType[]> = {
  3: ["conflict_of_interest_policy", "whistleblower_policy"],
  4: ["compensation_analysis", "gift_acceptance_policy"],
  5: ["third_party_evaluation", "strategic_plan"],
  7: CORE_DOCUMENTS,
};

const DOCUMENT_HINT =
  "PDF, up to 10MB. You can also add it later under Documents.";

/** The choices the schema accepts, so the form can never offer another. */
const LEADERSHIP = {
  decision_making_model:
    leadershipCharacterSchema.shape.decision_making_model.options,
  leader_accountability:
    leadershipCharacterSchema.shape.leader_accountability.options,
  leader_marital_status:
    leadershipCharacterSchema.shape.leader_marital_status.options,
};

const RESTRICTED_FUNDS_FOLLOW_UP =
  "A SAVE reviewer will ask you about your answer on restricted funds.";

const REFERENCE_ROWS = [1, 2, 3] as const;
const PARTNER_ROWS = [1, 2] as const;

function mergeDefaults(
  initialValues: Partial<VettingFormValues>,
): Partial<VettingFormValues> {
  return mergeFormDefaults(vettingDefaultValues, initialValues);
}

function FieldError({ id, message }: { id?: string; message?: string }) {
  if (!message) {
    return null;
  }

  return (
    <p className="text-sm text-[#9B2C2C]" id={id}>
      {message}
    </p>
  );
}

/**
 * The current error for a registered field, read from the form, so every
 * input shows its own message. Only two fields used to show theirs: a step
 * refused for any other answer showed nothing at all.
 */
function useFieldError(name: string | undefined) {
  const context = useFormContext<VettingFormValues>();

  if (!context || !name) {
    return {};
  }

  const message =
    context.formState.errors[name as keyof VettingFormValues]?.message;

  if (typeof message !== "string" || !message) {
    return {};
  }

  return { errorId: `${name}-error`, message };
}

function errorProps(
  error: { errorId?: string },
  describedBy: string | undefined,
) {
  return {
    "aria-describedby": error.errorId ?? describedBy,
    "aria-invalid": error.errorId ? true : undefined,
  };
}

/**
 * The form element, with the form's state available to every input inside
 * it (the inputs read their own errors from it).
 */
function ProvidedForm({
  children,
  methods,
  ...props
}: React.FormHTMLAttributes<HTMLFormElement> & {
  methods: UseFormReturn<VettingFormValues>;
}) {
  return (
    <FormProvider {...methods}>
      <form {...props}>{children}</form>
    </FormProvider>
  );
}

/**
 * Everything wrong on the current step, in one place, announced when it
 * appears. Each entry moves focus to its field, and leaves the list once that
 * answer changes, which is not announced while the ministry is typing.
 */
function StepErrorSummary({
  errors,
  onSelect,
}: {
  errors: VettingFieldError[];
  onSelect: (field: VettingFieldError["field"]) => void;
}) {
  if (errors.length === 0) {
    return null;
  }

  return (
    <div
      aria-atomic={false}
      aria-relevant="additions"
      className="mt-6 rounded-2xl border border-[#D98C8C] bg-[#FFF1F1] px-4 py-3 text-sm text-[#9B2C2C]"
      role="alert"
    >
      <p className="font-semibold">
        {errors.length === 1
          ? "One answer on this step needs attention:"
          : `${errors.length} answers on this step need attention:`}
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {errors.map((error) => (
          <li key={error.field}>
            <button
              className="text-left underline underline-offset-2"
              onClick={() => onSelect(error.field)}
              type="button"
            >
              {error.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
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
  const error = useFieldError(props.name);

  return (
    <>
      <input
        id={props.name}
        {...props}
        {...errorProps(error, props["aria-describedby"])}
        ref={ref}
        readOnly={readOnly}
        className={`w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480] outline-none transition placeholder:text-[#7088A5] focus:border-[#1A4480] focus:ring-2 focus:ring-[#1A4480]/10 ${readOnly ? "cursor-not-allowed bg-[#F4EFE4] text-[#7088A5]" : ""} ${props.className ?? ""}`}
      />
      <FieldError id={error.errorId} message={error.message} />
    </>
  );
});

const SelectInput = forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(function SelectInput({ children, disabled = false, ...props }, ref) {
  const error = useFieldError(props.name);

  return (
    <>
      <select
        id={props.name}
        {...props}
        {...errorProps(error, props["aria-describedby"])}
        ref={ref}
        disabled={disabled}
        className={`w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480] outline-none transition focus:border-[#1A4480] focus:ring-2 focus:ring-[#1A4480]/10 ${disabled ? "cursor-not-allowed bg-[#F4EFE4] text-[#7088A5]" : ""} ${props.className ?? ""}`}
      >
        {/* Nothing is pre-selected: the ministry chooses every answer. */}
        <option value="">Select…</option>
        {children}
      </select>
      <FieldError id={error.errorId} message={error.message} />
    </>
  );
});

function Options({ values }: { values: readonly string[] }) {
  return (
    <>
      {values.map((value) => (
        <option key={value} value={value}>
          {value}
        </option>
      ))}
    </>
  );
}

const TextArea = forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
    readOnly?: boolean;
  }
>(function TextArea({ readOnly = false, ...props }, ref) {
  const error = useFieldError(props.name);

  return (
    <>
      <textarea
        id={props.name}
        {...props}
        {...errorProps(error, props["aria-describedby"])}
        ref={ref}
        readOnly={readOnly}
        className={`min-h-[120px] w-full rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3 text-[#1A4480] outline-none transition placeholder:text-[#7088A5] focus:border-[#1A4480] focus:ring-2 focus:ring-[#1A4480]/10 ${readOnly ? "cursor-not-allowed bg-[#F4EFE4] text-[#7088A5]" : ""} ${props.className ?? ""}`}
      />
      <FieldError id={error.errorId} message={error.message} />
    </>
  );
});

/**
 * A 1 to 5 self-rating that starts unanswered. It replaced a range slider,
 * which always holds a value (its midpoint until moved), so a ministry that
 * never touched it submitted a 3.
 */
function RatingInput({
  disabled = false,
  labelledBy,
  name,
  onChange,
  value,
}: {
  disabled?: boolean;
  labelledBy: string;
  name: keyof VettingFormValues;
  onChange: (value: number) => void;
  value?: number;
}) {
  const error = useFieldError(name);

  return (
    <>
      <div
        {...errorProps(error, undefined)}
        aria-labelledby={labelledBy}
        className="grid grid-cols-5 gap-2 rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] p-1"
        id={groupId(name)}
        role="group"
        tabIndex={-1}
      >
        {[1, 2, 3, 4, 5].map((option) => (
          <button
            aria-pressed={value === option}
            className={`rounded-[14px] px-4 py-2 text-sm font-semibold transition ${
              value === option
                ? "bg-[#1A4480] text-white"
                : "text-[#7088A5] hover:bg-[#F4EFE4]"
            } ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
            disabled={disabled}
            key={option}
            onClick={() => onChange(option)}
            type="button"
          >
            {option}
          </button>
        ))}
      </div>
      <FieldError id={error.errorId} message={error.message} />
    </>
  );
}

function StepHeader({ currentStep }: { currentStep: number }) {
  const progress = ((currentStep + 1) / vettingStepTitles.length) * 100;

  return (
    <div className="rounded-[28px] border border-[#D8D1C3] bg-white px-6 py-5 shadow-[0_18px_40px_rgba(26,68,128,0.06)]">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <p className="text-sm font-semibold uppercase tracking-[0.3em] text-[#7088A5]">
          Step {currentStep + 1} of {vettingStepTitles.length}.{" "}
          {vettingStepTitles[currentStep]}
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

/** Fields answered Yes or No. */
type YesNoField = {
  [K in keyof VettingFormValues]-?: NonNullable<
    VettingFormValues[K]
  > extends boolean
    ? K
    : never;
}[keyof VettingFormValues];

/** Where a group of buttons is focused from the step's error summary. */
function groupId(name: keyof VettingFormValues) {
  return `${name}-group`;
}

/** One question across half the step's width, or all of it. */
function Question({
  children,
  hint,
  label,
  name,
  wide = false,
}: {
  children: ReactNode;
  hint?: string;
  label: string;
  name: keyof VettingFormValues;
  wide?: boolean;
}) {
  return (
    <div className={`space-y-2 ${wide ? "md:col-span-2" : ""}`}>
      <label className="text-sm font-medium" htmlFor={name}>
        {label}
      </label>
      {hint ? <p className="text-xs leading-5 text-[#7088A5]">{hint}</p> : null}
      {children}
    </div>
  );
}

/** A question answered Yes or No, with its own error beside it. */
function YesNoQuestion({
  children,
  label,
  name,
  readOnly,
  wide = false,
}: {
  /** Asked only after this answer, such as "please explain". */
  children?: ReactNode;
  label: string;
  name: YesNoField;
  readOnly: boolean;
  wide?: boolean;
}) {
  const { setValue, watch } = useFormContext<VettingFormValues>();
  const error = useFieldError(name);
  const value = watch(name);

  return (
    <div className={`space-y-2 ${wide ? "md:col-span-2" : ""}`}>
      <p className="text-sm font-medium" id={`${name}-label`}>
        {label}
      </p>
      <div
        {...errorProps(error, undefined)}
        aria-labelledby={`${name}-label`}
        className="grid grid-cols-2 gap-2 rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] p-1"
        id={groupId(name)}
        role="group"
        tabIndex={-1}
      >
        {[false, true].map((option) => (
          <button
            aria-pressed={value === option}
            className={`rounded-[14px] px-4 py-2 text-sm font-semibold transition ${
              value === option
                ? "bg-[#1A4480] text-white"
                : "text-[#7088A5] hover:bg-[#F4EFE4]"
            } ${readOnly ? "cursor-not-allowed opacity-70" : ""}`}
            disabled={readOnly}
            key={String(option)}
            onClick={() => setValue(name, option)}
            type="button"
          >
            {option ? "Yes" : "No"}
          </button>
        ))}
      </div>
      <FieldError id={error.errorId} message={error.message} />
      {children}
    </div>
  );
}

/**
 * What the ministry already said in its inquiry, beside the question it
 * answers. It is shown, never filled in: it becomes an answer only when the
 * ministry uses it, and can be edited afterwards.
 */
function FromInquiry({
  children,
  onUse,
  useLabel = "Use this answer",
}: {
  children: ReactNode;
  /** Left out once the question has an answer, so nothing is overwritten. */
  onUse?: () => void;
  useLabel?: string;
}) {
  return (
    <div className="rounded-2xl border border-[#C9BA98] bg-[#FFF8E8] px-4 py-3 text-sm leading-6 text-[#1A4480]">
      <p className="break-words">
        <span className="font-semibold">From your inquiry:</span> {children}
      </p>
      {onUse ? (
        <button
          className="mt-1 py-1 font-semibold underline underline-offset-4"
          onClick={onUse}
          type="button"
        >
          {useLabel}
        </button>
      ) : null}
    </div>
  );
}

/** Stored answers, listed for the ministry to read. */
function AnswerList({
  rows,
  title,
}: {
  rows: { label: string; value: string }[];
  title: string;
}) {
  return (
    <details
      className="rounded-2xl border border-[#D8D1C3] bg-[#FFFDF8] px-4 py-3"
      open
    >
      <summary className="cursor-pointer text-sm font-semibold text-[#1A4480]">
        {title}
      </summary>
      <dl className="mt-2 divide-y divide-[#E8E0D3] text-sm leading-6">
        {rows.map((row) => (
          <div
            className="grid gap-x-4 py-2 sm:grid-cols-[1fr_1.2fr]"
            key={row.label}
          >
            <dt className="text-[#7088A5]">{row.label}</dt>
            <dd className="min-w-0 whitespace-pre-line break-words text-[#1A4480]">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function CheckboxCard({
  checked,
  disabled = false,
  label,
  name,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  name: keyof VettingFormValues;
  onToggle: () => void;
}) {
  const error = useFieldError(name);

  return (
    <div className="space-y-2">
      <label
        className={`flex items-center gap-3 rounded-2xl border border-[#D8D1C3] px-4 py-3 text-sm text-[#1A4480] ${
          disabled ? "bg-[#F4EFE4] text-[#7088A5]" : "bg-[#FFFDF8]"
        }`}
      >
        <input
          {...errorProps(error, undefined)}
          checked={checked}
          disabled={disabled}
          name={name}
          onChange={onToggle}
          type="checkbox"
        />
        <span>{label}</span>
      </label>
      <FieldError id={error.errorId} message={error.message} />
    </div>
  );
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
        Submitted on {new Date(submittedAt).toLocaleDateString()}. Your Complete
        Application is now read-only while review is completed.
      </p>
    </div>
  );
}

export function VettingForm({
  applicationId,
  applicationStatus,
  canPreview,
  currentViewMode,
  initialStep = 0,
  initialValues,
  inquiryContext,
  organizationId,
  previewNav,
  readOnly,
  submittedAt,
  uploadedDocuments: initialDocuments,
}: VettingFormProps) {
  const supabase = useMemo(() => createClient(), []);
  const db = supabase;
  const [currentStep, setCurrentStep] = useState(initialStep);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [stepErrors, setStepErrors] = useState<VettingFieldError[]>([]);
  const [confirmationVisible, setConfirmationVisible] = useState(false);
  const [processingVisible, setProcessingVisible] = useState(false);
  const [processingStatus, setProcessingStatus] = useState<string | null>(
    applicationStatus,
  );
  const [pendingFiles, setPendingFiles] = useState<FileState>({});
  const [uploadedDocuments, setUploadedDocuments] = useState(initialDocuments);
  const [uploading, setUploading] = useState<UploadingState>({});
  const [isPending, startTransition] = useTransition();

  const form = useForm<VettingFormValues>({
    defaultValues: mergeDefaults(initialValues),
  });
  useClearErrorOnChange(form);

  const marriageSexualityPublic = form.watch("marriage_sexuality_public");
  const familyOnBoard = form.watch("family_on_board");
  const recentDeficit = form.watch("recent_deficit");
  const negativePress = form.watch("negative_press");
  const restrictedFundsMisused = form.watch("restricted_funds_misused");
  const ecfaStatus = form.watch("ecfa_status");
  const everEcfaMember = ecfaStatus === "current" || ecfaStatus === "former";
  const { boardSize, fundingRationale, keyMetric, leadName, peopleReached } =
    inquiryContext;
  // Left out of an application submitted before these were asked again.
  const asksRiskAgain =
    inquiryContext.riskReconfirmation &&
    (!readOnly ||
      RISK_QUESTIONS.some(
        ({ field }) => typeof form.watch(`recent_${field}`) === "boolean",
      ));
  const outputUnanswered =
    !Number.isFinite(form.watch("primary_output_count")) &&
    !form.watch("primary_output_unit")?.trim();

  const focusField = (field: VettingFieldError["field"]) => {
    form.setFocus(field as FieldPath<VettingFormValues>);
    // Yes/No and rating buttons are not registered inputs: focus the group.
    document.getElementById(groupId(field))?.focus();
  };

  useEffect(() => {
    if (!processingVisible || !applicationId) {
      return;
    }

    let cancelled = false;

    const poll = async () => {
      try {
        const response = await fetch(`/api/status/${applicationId}`, {
          cache: "no-store",
        });

        if (!response.ok || cancelled) {
          return;
        }

        const body = (await response.json()) as { status?: string };
        const nextStatus = body.status ?? null;
        setProcessingStatus(nextStatus);

        if (nextStatus && nextStatus !== "vetting_submitted") {
          setProcessingVisible(false);
          setConfirmationVisible(true);
          toast.success("Background diligence checks are underway.");
        }
      } catch {
        // Ignore a single polling error and try again on the next interval.
      }
    };

    void poll();
    const interval = window.setInterval(() => {
      void poll();
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [applicationId, processingVisible]);

  const validateStep = async () => {
    const fields = vettingStepFields[currentStep];
    const errors = validateVettingStep(currentStep, form.getValues());

    fields.forEach((field) =>
      form.clearErrors(field as FieldPath<VettingFormValues>),
    );
    errors.forEach((error) =>
      form.setError(error.field as FieldPath<VettingFormValues>, {
        message: error.message,
        type: "manual",
      }),
    );
    setStepErrors(errors);

    return errors.length === 0;
  };

  const uploadDocument = async (field: VettingDocumentType, file: File) => {
    if (!applicationId || !organizationId) {
      return;
    }

    setUploading((current) => ({ ...current, [field]: true }));

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const uploaded = await uploadVettingDocument({
        applicationId,
        deps: {
          insertDocument: (row) => db.from("documents").insert(row),
          uploadToStorage: (storagePath, pdf) =>
            supabase.storage
              .from("ministry-documents")
              .upload(storagePath, pdf, STORAGE_UPLOAD_OPTIONS),
        },
        field,
        file,
        organizationId,
        uploadedBy: user?.id ?? null,
      });

      setUploadedDocuments((current) => ({ ...current, [field]: uploaded }));
      setPendingFiles((current) => ({ ...current, [field]: null }));
      toast.success("Document saved.");
    } catch (error) {
      const message =
        error instanceof DocumentUploadError || error instanceof Error
          ? error.message
          : "Unable to upload files.";
      setGlobalError(message);
      toast.error(message);
    } finally {
      setUploading((current) => ({ ...current, [field]: false }));
    }
  };

  // A document persists as soon as it is chosen. The last step has no Next
  // button, so waiting for a step advance meant nothing on that step reached
  // SAVE until final Submit, and a reload discarded it.
  const updatePendingFile =
    (field: VettingDocumentType) => (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0] ?? null;
      setPendingFiles((current) => ({
        ...current,
        [field]: file,
      }));

      if (file) {
        void uploadDocument(field, file);
      }
    };

  const handleSaveDraft = () => {
    startTransition(async () => {
      setGlobalError(null);

      const result = await saveVettingDraft(form.getValues(), applicationId);

      if (result.error) {
        setGlobalError(result.error);
        toast.error(result.error);
        return;
      }

      toast.success("SAVE Standard draft saved.");
    });
  };

  const uploadStepFiles = async () => {
    const fields = STEP_DOCUMENT_FIELDS[currentStep] ?? [];

    if (!applicationId || !organizationId) {
      return;
    }

    for (const field of fields) {
      const file = pendingFiles[field];

      if (!file) {
        continue;
      }

      setUploading((current) => ({ ...current, [field]: true }));

      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        const uploaded = await uploadVettingDocument({
          applicationId,
          deps: {
            insertDocument: (row) => db.from("documents").insert(row),
            uploadToStorage: (storagePath, pdf) =>
              supabase.storage
                .from("ministry-documents")
                .upload(storagePath, pdf, STORAGE_UPLOAD_OPTIONS),
          },
          field,
          file,
          organizationId,
          uploadedBy: user?.id ?? null,
        });

        setUploadedDocuments((current) => ({
          ...current,
          [field]: uploaded,
        }));
        setPendingFiles((current) => ({
          ...current,
          [field]: null,
        }));
      } finally {
        setUploading((current) => ({ ...current, [field]: false }));
      }
    }
  };

  const handleNext = () => {
    startTransition(async () => {
      setGlobalError(null);
      const isValid = await validateStep();

      if (!isValid) {
        return;
      }

      try {
        await uploadStepFiles();
      } catch (error) {
        const nextMessage =
          error instanceof Error ? error.message : "Unable to upload files.";
        setGlobalError(nextMessage);
        toast.error(nextMessage);
        return;
      }

      const result = await saveVettingDraft(form.getValues(), applicationId);

      if (result.error) {
        setGlobalError(result.error);
        toast.error(result.error);
        return;
      }

      toast.success("SAVE Standard draft saved.");
      setCurrentStep((step) =>
        Math.min(step + 1, vettingStepTitles.length - 1),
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

      try {
        await uploadStepFiles();
      } catch (error) {
        const nextMessage =
          error instanceof Error ? error.message : "Unable to upload files.";
        setGlobalError(nextMessage);
        toast.error(nextMessage);
        return;
      }

      // The signer's own date: in the evening, UTC is already tomorrow.
      const result = await submitVetting(
        { ...values, signed_at: localDate() },
        applicationId,
      );

      if (result.error) {
        setGlobalError(result.error);
        toast.error(result.error);
        return;
      }

      // The submission is recorded either way. If the evaluation could not be
      // started, SAVE staff start it: there is nothing to wait for here.
      if (result.evaluationStarted === false) {
        toast.success("Complete Application submitted.");
        setConfirmationVisible(true);
        return;
      }

      toast.success(
        "Complete Application submitted. Processing your submission...",
      );
      setProcessingStatus("vetting_submitted");
      setProcessingVisible(true);
    });
  };

  if (processingVisible) {
    return (
      <main className="min-h-screen bg-[#F9F6F0] px-6 py-10">
        <div className="mx-auto max-w-6xl space-y-8">
          <MinistryNav
            active="vetting"
            canPreview={canPreview}
            currentViewMode={currentViewMode}
            preview={previewNav}
          />
          <div className="mx-auto max-w-3xl rounded-[32px] border border-[#D8D1C3] bg-white px-8 py-12 text-center shadow-[0_25px_80px_rgba(26,68,128,0.08)]">
            <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
              Processing Submission
            </p>
            <h1
              className="mt-6 text-5xl leading-tight text-[#1A4480]"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              Your Complete Application is being processed.
            </h1>
            <p className="mt-6 text-lg leading-8 text-[#4F6357]">
              This can take up to a minute while SAVE runs your external checks
              and prepares your file for reviewer assessment.
            </p>
            <div className="mx-auto mt-8 h-3 max-w-xl overflow-hidden rounded-full bg-[#E8E0D3]">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-[#C09A45]" />
            </div>
            <p className="mt-4 text-sm text-[#7088A5]">
              Current status:{" "}
              {processingStatus?.replace(/_/g, " ") ?? "pending"}
            </p>
          </div>
        </div>
      </main>
    );
  }

  if (confirmationVisible) {
    return (
      <main className="min-h-screen bg-[#F9F6F0] px-6 py-10">
        <div className="mx-auto max-w-6xl space-y-8">
          <MinistryNav
            active="vetting"
            canPreview={canPreview}
            currentViewMode={currentViewMode}
            preview={previewNav}
          />
          <div className="mx-auto max-w-3xl rounded-[32px] border border-[#D8D1C3] bg-white px-8 py-12 text-center shadow-[0_25px_80px_rgba(26,68,128,0.08)]">
            <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
              Complete Application submitted
            </p>
            <h1
              className="mt-6 text-5xl leading-tight text-[#1A4480]"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              Your Complete Application has been submitted.
            </h1>
            <p className="mt-6 text-lg leading-8 text-[#4F6357]">
              Our team will be in touch within 2–3 weeks.
            </p>
          </div>
        </div>
      </main>
    );
  }

  const renderDocumentField = (field: VettingDocumentType) => {
    const existing = uploadedDocuments[field];
    const pending = pendingFiles[field];

    return (
      <div className="space-y-2" key={field}>
        <label
          className="text-sm font-medium text-[#1A4480]"
          htmlFor={`document-${field}`}
        >
          {DOCUMENT_LABELS[field]}
        </label>
        {!readOnly ? (
          <p className="text-xs leading-5 text-[#7088A5]">{DOCUMENT_HINT}</p>
        ) : null}
        <TextInput
          accept="application/pdf"
          disabled={readOnly}
          id={`document-${field}`}
          onChange={updatePendingFile(field)}
          type="file"
        />
        {uploading[field] ? (
          <p className="text-xs text-[#7088A5]">Uploading...</p>
        ) : null}
        {pending ? (
          <p className="text-xs text-[#7088A5]">Selected: {pending.name}</p>
        ) : null}
        {existing ? (
          <p className="text-xs text-[#2F7A53]">
            Uploaded: {existing.fileName}
          </p>
        ) : null}
      </div>
    );
  };

  /** The document an answer asks for; one already sent is always shown. */
  const renderDocumentWhen = (asked: unknown, field: VettingDocumentType) =>
    asked === true || uploadedDocuments[field]
      ? renderDocumentField(field)
      : null;

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-6 py-10 text-[#1A4480]">
      <div className="mx-auto max-w-6xl space-y-8">
        <MinistryNav
          active="vetting"
          canPreview={canPreview}
          currentViewMode={currentViewMode}
          preview={previewNav}
        />
        <ReadOnlyBanner submittedAt={submittedAt} />
        {!readOnly ? <StepHeader currentStep={currentStep} /> : null}

        <section className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
          <aside className="rounded-[32px] border border-[#D8D1C3] bg-[linear-gradient(135deg,#FFFDF8_0%,#F4EFE4_100%)] p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)]">
            <p className="text-sm font-semibold uppercase tracking-[0.3em] text-[#7088A5]">
              Current Section
            </p>
            <h1
              className="mt-4 text-4xl leading-tight"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              {readOnly
                ? "Complete Application submitted"
                : vettingStepTitles[currentStep]}
            </h1>
            <p className="mt-4 text-base leading-8 text-[#4F6357]">
              {readOnly
                ? "Your submitted responses are shown below for reference."
                : "Complete each section carefully. Every Next click saves your draft and keeps your progress intact."}
            </p>

            {restrictedFundsMisused ? (
              <div className="mt-6 rounded-2xl border border-[#D98C8C] bg-[#FFF1F1] px-4 py-3 text-sm text-[#9B2C2C]">
                {RESTRICTED_FUNDS_FOLLOW_UP}
              </div>
            ) : null}
          </aside>

          <ProvidedForm
            className="rounded-[32px] border border-[#D8D1C3] bg-white p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)]"
            noValidate
            methods={form}
            onSubmit={handleSubmit}
          >
            <div className="space-y-6">
              {(readOnly || currentStep === 0) && (
                <div className="space-y-6">
                  <div className="space-y-2 rounded-[24px] border border-[#D8D1C3] bg-[#FFFDF8] px-5 py-4 text-sm leading-7 text-[#4F6357]">
                    <p className="font-semibold text-[#1A4480]">
                      How SAVE uses your answers
                    </p>
                    <p>
                      SAVE staff review everything you submit here. Your answers
                      inform SAVE&apos;s assessment across six categories and
                      may identify areas for reviewer follow-up. SAVE may
                      contact the references you provide and conducts
                      independent checks using public information. Your
                      submitted information, findings, and reviewer notes remain
                      within the SAVE review process unless information is
                      included in an approved donor-facing SAVE Brief.
                    </p>
                    <p>
                      SAVE uses AI to help its staff summarize what you submit,
                      read some of your documents and search public information.
                      What AI produces is a working aid for staff. SAVE&apos;s
                      reviewers, not AI, make every assessment decision.
                    </p>
                  </div>

                  {inquiryContext.sections.length > 0 ? (
                    <section className="space-y-3">
                      <h2 className="text-lg font-semibold">
                        What you told us in your inquiry
                      </h2>
                      <p className="text-sm leading-6 text-[#4F6357]">
                        These answers carry over, so this application does not
                        ask for them again. Your inquiry stays on record as you
                        submitted it.
                      </p>
                      {inquiryContext.sections.map((section) => (
                        <AnswerList
                          key={section.title}
                          rows={section.rows}
                          title={section.title}
                        />
                      ))}
                    </section>
                  ) : null}

                  <YesNoQuestion
                    label="Are your inquiry answers still accurate?"
                    name="inquiry_still_accurate"
                    readOnly={readOnly}
                  >
                    {form.watch("inquiry_still_accurate") === false ? (
                      <Question
                        hint="Say which answer has changed and what it should be now. A SAVE reviewer reads this beside your inquiry."
                        label="What has changed?"
                        name="inquiry_changes"
                      >
                        <TextArea
                          maxLength={1500}
                          readOnly={readOnly}
                          {...form.register("inquiry_changes")}
                        />
                      </Question>
                    ) : null}
                  </YesNoQuestion>

                  {asksRiskAgain ? (
                    <section className="space-y-5 rounded-[24px] border border-[#D8D1C3] px-5 py-5">
                      <div className="space-y-1">
                        <h2 className="text-lg font-semibold">
                          Three questions about the last five years
                        </h2>
                        {!readOnly ? (
                          <p className="text-sm leading-6 text-[#4F6357]">
                            Your inquiry asked these without naming a time
                            period. Please answer them for the last five years.
                            Your earlier answers stay on record as you gave
                            them. {RISK_HELP}
                          </p>
                        ) : null}
                      </div>
                      {RISK_QUESTIONS.map(
                        ({ detailsField, field, question }) => {
                          const recent = `recent_${field}` as const;
                          const details = `recent_${detailsField}` as const;

                          return (
                            <YesNoQuestion
                              key={field}
                              label={question}
                              name={recent}
                              readOnly={readOnly}
                            >
                              {form.watch(recent) ? (
                                <Question
                                  label={RISK_DETAILS_LABEL}
                                  name={details}
                                >
                                  <TextArea
                                    maxLength={RISK_DETAILS_MAX_LENGTH}
                                    readOnly={readOnly}
                                    {...form.register(details)}
                                  />
                                </Question>
                              ) : null}
                            </YesNoQuestion>
                          );
                        },
                      )}
                    </section>
                  ) : null}

                  {inquiryContext.earlierAnswers.length > 0 ? (
                    <section className="space-y-3">
                      <p className="text-sm leading-6 text-[#4F6357]">
                        This application no longer asks the questions below. The
                        answers you gave stay on record for SAVE&apos;s
                        reviewers.
                      </p>
                      <AnswerList
                        rows={inquiryContext.earlierAnswers}
                        title="Your earlier answers"
                      />
                    </section>
                  ) : null}
                </div>
              )}

              {(readOnly || currentStep === 1) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <Question
                    label="Briefly describe the lead pastor or executive director's call to ministry"
                    name="leader_conversion_narrative"
                    wide
                  >
                    <TextArea
                      maxLength={750}
                      readOnly={readOnly}
                      {...form.register("leader_conversion_narrative")}
                    />
                  </Question>
                  <Question
                    label="Leader Marital Status"
                    name="leader_marital_status"
                  >
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("leader_marital_status")}
                    >
                      <Options values={LEADERSHIP.leader_marital_status} />
                    </SelectInput>
                  </Question>
                  <Question
                    label="Leader Accountability"
                    name="leader_accountability"
                  >
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("leader_accountability")}
                    >
                      <Options values={LEADERSHIP.leader_accountability} />
                    </SelectInput>
                  </Question>
                  <Question
                    label="Decision-Making Model"
                    name="decision_making_model"
                    wide
                  >
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("decision_making_model")}
                    >
                      <Options values={LEADERSHIP.decision_making_model} />
                    </SelectInput>
                  </Question>
                  <YesNoQuestion
                    label="Is the lead leader's compensation set by the board without their vote?"
                    name="compensation_set_by_board"
                    readOnly={readOnly}
                    wide
                  />
                  <Question
                    label={
                      'Describe any significant leadership conflict in the last 3 years and how it was resolved. If none, write "None."'
                    }
                    name="leadership_conflict_notes"
                    wide
                  >
                    <TextArea
                      maxLength={750}
                      readOnly={readOnly}
                      {...form.register("leadership_conflict_notes")}
                    />
                  </Question>
                  <div className="space-y-2 md:col-span-2">
                    <p
                      className="text-sm font-medium"
                      id="board_confrontation_willingness-label"
                    >
                      Board confrontation willingness
                    </p>
                    <p className="text-xs leading-5 text-[#7088A5]">
                      Your view as the ministry&apos;s leadership. SAVE asks
                      board members about this separately and in confidence, as
                      part of Voice Alignment.
                    </p>
                    <RatingInput
                      disabled={readOnly}
                      labelledBy="board_confrontation_willingness-label"
                      name="board_confrontation_willingness"
                      onChange={(value) =>
                        form.setValue("board_confrontation_willingness", value)
                      }
                      value={form.watch("board_confrontation_willingness")}
                    />
                    <div className="flex justify-between gap-4 text-xs text-[#7088A5]">
                      <span>1 = No mechanism exists</span>
                      <span>5 = Demonstrated history of accountability</span>
                    </div>
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 2) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <YesNoQuestion
                    label="Are staff required to affirm your doctrinal statement annually?"
                    name="doctrinal_affirmation_required"
                    readOnly={readOnly}
                    wide
                  />
                  <Question
                    label="How is the gospel presented in your primary outreach?"
                    name="gospel_presentation"
                    wide
                  >
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("gospel_presentation")}
                    />
                  </Question>
                  <Question
                    label="Syncretism Practice"
                    name="syncretism_practice"
                  >
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("syncretism_practice")}
                    >
                      <Options
                        values={
                          doctrinalDepthSchema.shape.syncretism_practice.options
                        }
                      />
                    </SelectInput>
                  </Question>
                  <YesNoQuestion
                    label="Is your ministry's position on marriage and sexuality publicly stated?"
                    name="marriage_sexuality_public"
                    readOnly={readOnly}
                  />
                  {(readOnly || marriageSexualityPublic) && (
                    <Question
                      label="Marriage and Sexuality URL"
                      name="marriage_sexuality_url"
                      wide
                    >
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("marriage_sexuality_url")}
                      />
                    </Question>
                  )}
                </div>
              )}

              {(readOnly || currentStep === 3) && (
                <div className="grid gap-5 md:grid-cols-2">
                  {!readOnly && boardSize !== null ? (
                    <div className="md:col-span-2">
                      <FromInquiry>board size, {boardSize}.</FromInquiry>
                    </div>
                  ) : null}
                  <Question
                    label="How many board members are independent?"
                    name="independent_board_count"
                  >
                    <TextInput
                      readOnly={readOnly}
                      type="number"
                      {...form.register("independent_board_count", {
                        valueAsNumber: true,
                      })}
                    />
                  </Question>
                  <Question
                    label="Board Meeting Frequency"
                    name="board_meeting_frequency"
                  >
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("board_meeting_frequency")}
                    >
                      <Options
                        values={
                          governanceSchema.shape.board_meeting_frequency.options
                        }
                      />
                    </SelectInput>
                  </Question>
                  <YesNoQuestion
                    label="Conflict of Interest Policy"
                    name="conflict_of_interest_policy"
                    readOnly={readOnly}
                  >
                    {renderDocumentWhen(
                      form.watch("conflict_of_interest_policy"),
                      "conflict_of_interest_policy",
                    )}
                  </YesNoQuestion>
                  <YesNoQuestion
                    label="Whistleblower Policy"
                    name="whistleblower_policy"
                    readOnly={readOnly}
                  >
                    {renderDocumentWhen(
                      form.watch("whistleblower_policy"),
                      "whistleblower_policy",
                    )}
                  </YesNoQuestion>
                  <YesNoQuestion
                    label="Does the board conduct a formal annual review of the executive director?"
                    name="annual_ed_review"
                    readOnly={readOnly}
                  />
                  <YesNoQuestion
                    label="Are any family members of the lead leader on the board?"
                    name="family_on_board"
                    readOnly={readOnly}
                  />
                  {(readOnly || familyOnBoard) && (
                    <Question
                      label="Family on Board Relationship"
                      name="family_on_board_relationship"
                      wide
                    >
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("family_on_board_relationship")}
                      />
                    </Question>
                  )}
                  <Question
                    label="Board turnover in the last 3 years, and the reasons (optional)"
                    name="board_turnover_notes"
                    wide
                  >
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("board_turnover_notes")}
                    />
                  </Question>
                </div>
              )}

              {(readOnly || currentStep === 4) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <fieldset className="md:col-span-2">
                    <legend className="text-sm font-medium">
                      What share of your expenses goes to programs, and what
                      share to overhead?
                    </legend>
                    <p className="mt-1 text-xs leading-5 text-[#7088A5]">
                      Whole-number percentages that add up to 100 or less.
                    </p>
                    <div className="mt-3 grid gap-5 md:grid-cols-2">
                      <Question label="Program (%)" name="program_expense_pct">
                        <TextInput
                          readOnly={readOnly}
                          type="number"
                          {...form.register("program_expense_pct", {
                            valueAsNumber: true,
                          })}
                        />
                      </Question>
                      <Question
                        label="Overhead (%)"
                        name="overhead_expense_pct"
                      >
                        <TextInput
                          readOnly={readOnly}
                          type="number"
                          {...form.register("overhead_expense_pct", {
                            valueAsNumber: true,
                          })}
                        />
                      </Question>
                    </div>
                  </fieldset>
                  <Question
                    label="Reserve Fund Level"
                    name="reserve_fund_level"
                    wide
                  >
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("reserve_fund_level")}
                    >
                      <Options
                        values={
                          financialStewardshipSchema.shape.reserve_fund_level
                            .options
                        }
                      />
                    </SelectInput>
                  </Question>
                  <YesNoQuestion
                    label="Has your organization operated at a deficit in the last 3 years?"
                    name="recent_deficit"
                    readOnly={readOnly}
                    wide
                  >
                    {readOnly || recentDeficit ? (
                      <Question
                        label="Deficit Explanation"
                        name="deficit_explanation"
                      >
                        <TextArea
                          maxLength={250}
                          readOnly={readOnly}
                          {...form.register("deficit_explanation")}
                        />
                      </Question>
                    ) : null}
                  </YesNoQuestion>
                  <YesNoQuestion
                    label="Are donor-restricted funds tracked separately?"
                    name="restricted_funds_tracked"
                    readOnly={readOnly}
                  />
                  <YesNoQuestion
                    label="Have restricted funds ever been used for another purpose?"
                    name="restricted_funds_misused"
                    readOnly={readOnly}
                  />
                  {restrictedFundsMisused ? (
                    <div className="rounded-2xl border border-[#D98C8C] bg-[#FFF1F1] px-4 py-3 text-sm text-[#9B2C2C] md:col-span-2">
                      {RESTRICTED_FUNDS_FOLLOW_UP}
                    </div>
                  ) : null}
                  {renderDocumentWhen(!readOnly, "compensation_analysis")}
                  {renderDocumentWhen(!readOnly, "gift_acceptance_policy")}
                </div>
              )}

              {(readOnly || currentStep === 5) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <fieldset className="space-y-3 md:col-span-2">
                    <legend className="text-sm font-medium">
                      What is your ministry&apos;s primary output: how many, and
                      of what?
                    </legend>
                    {!readOnly && (peopleReached !== null || keyMetric) ? (
                      <FromInquiry
                        onUse={
                          peopleReached !== null && outputUnanswered
                            ? () => {
                                form.setValue(
                                  "primary_output_count",
                                  peopleReached,
                                );
                                form.setValue(
                                  "primary_output_unit",
                                  "people reached",
                                );
                              }
                            : undefined
                        }
                      >
                        {[
                          peopleReached !== null
                            ? `${peopleReached.toLocaleString("en-US")} unique people reached in the last 12 months.`
                            : null,
                          keyMetric ? `Key metric: “${keyMetric}”.` : null,
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      </FromInquiry>
                    ) : null}
                    <div className="grid gap-5 md:grid-cols-2">
                      <Question label="How many" name="primary_output_count">
                        <TextInput
                          readOnly={readOnly}
                          type="number"
                          {...form.register("primary_output_count", {
                            valueAsNumber: true,
                          })}
                        />
                      </Question>
                      <Question label="Of what" name="primary_output_unit">
                        <TextInput
                          readOnly={readOnly}
                          {...form.register("primary_output_unit")}
                          placeholder="e.g. people discipled"
                        />
                      </Question>
                    </div>
                  </fieldset>
                  <Question
                    label="Describe your ministry's theory of change"
                    name="theory_of_change"
                    wide
                  >
                    <TextArea
                      maxLength={750}
                      readOnly={readOnly}
                      {...form.register("theory_of_change")}
                    />
                  </Question>
                  <Question
                    label="Your primary strategy, in your own words, if it adds to your answer above (optional)"
                    name="strategy_description"
                    wide
                  >
                    <TextArea
                      maxLength={750}
                      readOnly={readOnly}
                      {...form.register("strategy_description")}
                    />
                  </Question>
                  <Question
                    label="How do you measure spiritual transformation?"
                    name="spiritual_measurement_method"
                    wide
                  >
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("spiritual_measurement_method")}
                    />
                  </Question>
                  <Question
                    label="Share one story of changed life or community impact (optional)"
                    name="case_study_1"
                    wide
                  >
                    <TextArea
                      maxLength={1000}
                      readOnly={readOnly}
                      {...form.register("case_study_1")}
                    />
                    {form.watch("case_study_1")?.trim() ? (
                      <CheckboxCard
                        checked={Boolean(form.watch("case_study_consent"))}
                        disabled={readOnly}
                        label="I have permission to share this story with SAVE, including from anyone who could be recognized in it."
                        name="case_study_consent"
                        onToggle={() =>
                          form.setValue(
                            "case_study_consent",
                            !form.watch("case_study_consent"),
                          )
                        }
                      />
                    ) : null}
                  </Question>
                  <YesNoQuestion
                    label="Has your ministry been evaluated by an independent third party?"
                    name="third_party_evaluation"
                    readOnly={readOnly}
                  >
                    {renderDocumentWhen(
                      form.watch("third_party_evaluation"),
                      "third_party_evaluation",
                    )}
                  </YesNoQuestion>
                  <div className="space-y-2">
                    <p
                      className="text-sm font-medium"
                      id="fruit_self_score-label"
                    >
                      Fruit self score
                    </p>
                    <p className="text-xs leading-5 text-[#7088A5]">
                      Your own view. SAVE treats it as self-reported context,
                      never as a verified result.
                    </p>
                    <RatingInput
                      disabled={readOnly}
                      labelledBy="fruit_self_score-label"
                      name="fruit_self_score"
                      onChange={(value) =>
                        form.setValue("fruit_self_score", value)
                      }
                      value={form.watch("fruit_self_score")}
                    />
                    <div className="flex justify-between gap-4 text-xs text-[#7088A5]">
                      <span>1 = Outputs unclear or untracked</span>
                      <span>5 = Documented and externally validated</span>
                    </div>
                  </div>
                  <Question
                    label="How would outside funding change your model?"
                    name="funding_impact"
                    wide
                  >
                    {!readOnly && fundingRationale ? (
                      <FromInquiry
                        onUse={
                          form.watch("funding_impact")?.trim()
                            ? undefined
                            : () =>
                                form.setValue(
                                  "funding_impact",
                                  fundingRationale,
                                )
                        }
                        useLabel="Start from this answer"
                      >
                        “{fundingRationale}”
                      </FromInquiry>
                    ) : null}
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("funding_impact")}
                    />
                  </Question>
                  {renderDocumentWhen(!readOnly, "strategic_plan")}
                </div>
              )}

              {(readOnly || currentStep === 6) && (
                <div className="space-y-6">
                  <div className="grid gap-4 md:grid-cols-2">
                    {REFERENCE_ROWS.map((index) => (
                      <div
                        className="space-y-4 rounded-[24px] border border-[#D8D1C3] bg-[#FFFDF8] p-5"
                        key={index}
                      >
                        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#7088A5]">
                          Reference {index}
                        </p>
                        <TextInput
                          aria-label={`Reference ${index} name`}
                          readOnly={readOnly}
                          {...form.register(`ref_${index}_name` as const)}
                          placeholder="Name"
                        />
                        <TextInput
                          aria-label={`Reference ${index} role`}
                          readOnly={readOnly}
                          {...form.register(`ref_${index}_role` as const)}
                          placeholder="Role"
                        />
                        <TextInput
                          aria-label={`Reference ${index} email`}
                          readOnly={readOnly}
                          {...form.register(`ref_${index}_email` as const)}
                          placeholder="Email"
                        />
                        <TextInput
                          aria-label={`Reference ${index} relationship`}
                          readOnly={readOnly}
                          {...form.register(
                            `ref_${index}_relationship` as const,
                          )}
                          placeholder="Relationship"
                        />
                      </div>
                    ))}
                  </div>

                  {inquiryContext.churchPartners ? (
                    <section className="space-y-3">
                      <p className="text-sm leading-6 text-[#4F6357]">
                        Your inquiry lists church partners among your funding
                        sources. You can name up to two (optional).
                      </p>
                      <div className="grid gap-4 md:grid-cols-2">
                        {PARTNER_ROWS.map((index) => (
                          <div
                            className="space-y-4 rounded-[24px] border border-[#D8D1C3] bg-[#FFFDF8] p-5"
                            key={index}
                          >
                            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#7088A5]">
                              Church Partner {index}
                            </p>
                            <TextInput
                              aria-label={`Church partner ${index} name`}
                              readOnly={readOnly}
                              {...form.register(
                                `partner_${index}_name` as const,
                              )}
                              placeholder="Church name"
                            />
                            <TextInput
                              aria-label={`Church partner ${index} pastor`}
                              readOnly={readOnly}
                              {...form.register(
                                `partner_${index}_pastor` as const,
                              )}
                              placeholder="Pastor name"
                            />
                            <TextInput
                              aria-label={`Church partner ${index} contact`}
                              readOnly={readOnly}
                              {...form.register(
                                `partner_${index}_contact` as const,
                              )}
                              placeholder="Contact"
                            />
                          </div>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  <div className="grid gap-5 md:grid-cols-2">
                    <YesNoQuestion
                      label="Has your organization received significant negative press in the last 5 years?"
                      name="negative_press"
                      readOnly={readOnly}
                      wide
                    >
                      {readOnly || negativePress ? (
                        <Question
                          label="Negative Press Notes"
                          name="negative_press_notes"
                        >
                          <TextArea
                            readOnly={readOnly}
                            {...form.register("negative_press_notes")}
                          />
                        </Question>
                      ) : null}
                    </YesNoQuestion>
                    <Question
                      hint={
                        inquiryContext.earlierEcfaNo
                          ? `You answered No when this question offered only Yes and No.${readOnly ? "" : " Choose whether you were once a member or never were."}`
                          : undefined
                      }
                      label="Are you a member of ECFA or an equivalent accountability body?"
                      name="ecfa_status"
                      wide
                    >
                      <SelectInput
                        disabled={readOnly}
                        {...form.register("ecfa_status")}
                      >
                        {ECFA_STATUS_OPTIONS.map(({ label, value }) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </SelectInput>
                    </Question>
                    {everEcfaMember ? (
                      <>
                        <Question label="Which body?" name="ecfa_body">
                          <TextInput
                            readOnly={readOnly}
                            {...form.register("ecfa_body")}
                          />
                        </Question>
                        <YesNoQuestion
                          label="Has your membership ever lapsed or been revoked?"
                          name="ecfa_lapsed"
                          readOnly={readOnly}
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 7) && (
                <div className="space-y-6">
                  <div className="grid gap-5 md:grid-cols-2">
                    {CORE_DOCUMENTS.map((field) => renderDocumentField(field))}
                  </div>
                  <div className="rounded-[24px] border border-[#D8D1C3] bg-[#FFFDF8] px-5 py-4">
                    <p className="text-sm leading-7 text-[#4F6357]">
                      SAVE staff review everything you submit here, and your
                      answers inform SAVE&apos;s assessment. Your submitted
                      information stays within the SAVE review process unless it
                      is included in an approved donor-facing SAVE Brief.
                    </p>
                  </div>
                  <div className="grid gap-5 md:grid-cols-2">
                    <CheckboxCard
                      checked={form.watch("attestation_complete")}
                      disabled={readOnly}
                      label="All information provided is accurate and complete to the best of my knowledge."
                      name="attestation_complete"
                      onToggle={() =>
                        form.setValue(
                          "attestation_complete",
                          !form.watch("attestation_complete"),
                        )
                      }
                    />
                    <CheckboxCard
                      checked={form.watch("attestation_research")}
                      disabled={readOnly}
                      label="I authorize SAVE to contact the references listed and conduct independent external research."
                      name="attestation_research"
                      onToggle={() =>
                        form.setValue(
                          "attestation_research",
                          !form.watch("attestation_research"),
                        )
                      }
                    />
                    {!readOnly &&
                    leadName &&
                    !form.watch("signatory_name")?.trim() ? (
                      <div className="md:col-span-2">
                        <FromInquiry
                          onUse={() =>
                            form.setValue("signatory_name", leadName)
                          }
                          useLabel="Sign with this name"
                        >
                          the lead leader is {leadName}. If someone else is
                          signing, type their name below.
                        </FromInquiry>
                      </div>
                    ) : null}
                    <Question label="Signatory Name" name="signatory_name">
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("signatory_name")}
                      />
                    </Question>
                    <Question label="Signatory Title" name="signatory_title">
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("signatory_title")}
                      />
                    </Question>
                    <p className="text-sm leading-6 text-[#4F6357] md:col-span-2">
                      {readOnly
                        ? `Signed on ${form.getValues("signed_at")}.`
                        : "Your signature is dated the day you submit."}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {!readOnly ? (
              <StepErrorSummary
                errors={stepErrors.filter(
                  ({ field }) =>
                    form.getFieldState(field, form.formState).error,
                )}
                onSelect={focusField}
              />
            ) : null}

            {globalError ? (
              <p className="mt-6 text-sm text-[#9B2C2C]">{globalError}</p>
            ) : null}

            {!readOnly ? (
              <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[#E8E0D3] pt-6">
                <button
                  className="rounded-2xl border border-[#D8D1C3] px-5 py-3 text-sm font-semibold text-[#1A4480] transition hover:bg-[#F4EFE4]"
                  disabled={currentStep === 0 || isPending}
                  onClick={() => {
                    setStepErrors([]);
                    setCurrentStep((step) => Math.max(step - 1, 0));
                  }}
                  type="button"
                >
                  Back
                </button>
                {currentStep < vettingStepTitles.length - 1 ? (
                  <button
                    className="rounded-2xl bg-[#1A4480] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#2A5FA0] disabled:cursor-not-allowed disabled:opacity-70"
                    disabled={isPending}
                    onClick={handleNext}
                    type="button"
                  >
                    {isPending ? "Saving..." : "Next"}
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    {/* The last step has no Next, which is what used to leave
                        the attestation and signatory unsaved until Submit. */}
                    <button
                      className="rounded-2xl border border-[#D8D1C3] px-5 py-3 text-sm font-semibold text-[#1A4480] transition hover:bg-[#F4EFE4] disabled:cursor-not-allowed disabled:opacity-70"
                      disabled={isPending}
                      onClick={handleSaveDraft}
                      type="button"
                    >
                      {isPending ? "Saving..." : "Save draft"}
                    </button>
                    <button
                      className="rounded-2xl bg-[#1A4480] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#2A5FA0] disabled:cursor-not-allowed disabled:opacity-70"
                      disabled={isPending}
                      type="submit"
                    >
                      {isPending
                        ? "Submitting..."
                        : "Submit Complete Application"}
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </ProvidedForm>
        </section>
      </div>
    </main>
  );
}

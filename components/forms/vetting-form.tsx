"use client";

import {
  forwardRef,
  useEffect,
  useMemo,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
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
  type VettingDocumentType,
  type VettingFieldError,
  validateVettingStep,
  vettingDefaultValues,
  vettingDocumentTypes,
  vettingStepFields,
  vettingStepTitles,
  type VettingFormValues,
} from "@/lib/vetting";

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
  doctrinal_statement: "Doctrinal statement (if not publicly available)",
  form_990: "Most recent Form 990 (if applicable)",
};

const STEP_DOCUMENT_FIELDS: Record<number, readonly VettingDocumentType[]> = {
  7: vettingDocumentTypes,
};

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
 * appears. Each entry moves focus to its field.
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
        role="group"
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
          Step {currentStep + 1} of 8. {vettingStepTitles[currentStep]}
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

  const marriageSexualityPublic = form.watch("marriage_sexuality_public");
  const familyOnBoard = form.watch("family_on_board");
  const recentDeficit = form.watch("recent_deficit");
  const negativePress = form.watch("negative_press");
  const ecfaMember = form.watch("ecfa_member");
  const restrictedFundsMisused = form.watch("restricted_funds_misused");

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

  // A document persists as soon as it is chosen. Step 8 has no Next button, so
  // waiting for a step advance meant nothing on that step reached SAVE until
  // final Submit, and a reload discarded it.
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

      const result = await submitVetting(values, applicationId);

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
        <label className="text-sm font-medium text-[#1A4480]">
          {DOCUMENT_LABELS[field]}
        </label>
        <TextInput
          accept="application/pdf"
          disabled={readOnly}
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
                This will be reviewed carefully by our team. Please explain in
                the notes field.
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
                <div className="grid gap-5 md:grid-cols-2">
                  <div className="rounded-[24px] border border-[#D8D1C3] bg-[#FFFDF8] px-5 py-4 md:col-span-2">
                    <p className="text-sm font-semibold text-[#1A4480]">
                      How SAVE uses your answers
                    </p>
                    <p className="mt-2 text-sm leading-7 text-[#4F6357]">
                      SAVE staff review everything you submit here. Your answers
                      inform SAVE&apos;s assessment across six categories and
                      may identify areas for reviewer follow-up. SAVE also uses
                      AI-assisted analysis to help summarize submitted materials
                      for reviewers; an AI summary is not the assessment itself.
                      SAVE may contact the references you provide and conducts
                      independent checks using public information. Your
                      submitted information, findings, and reviewer notes remain
                      within the SAVE review process unless information is
                      included in an approved donor-facing SAVE Brief.
                    </p>
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Briefly describe the lead pastor or executive
                      director&apos;s call to ministry
                    </label>
                    <TextArea
                      maxLength={750}
                      readOnly={readOnly}
                      {...form.register("leader_conversion_narrative")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Leader Marital Status
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("leader_marital_status")}
                    >
                      {[
                        "Married and stable",
                        "Single",
                        "Widowed",
                        "Divorced, prior to ministry",
                        "Divorced, during ministry",
                      ].map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Leader Accountability
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("leader_accountability")}
                    >
                      {["Yes, formal structure", "Yes, informal", "No"].map(
                        (option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ),
                      )}
                    </SelectInput>
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Decision-Making Model
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("decision_making_model")}
                    >
                      {[
                        "Lead pastor unilaterally",
                        "Lead pastor with staff input",
                        "Board approval required",
                        "Congregational vote",
                        "Elder plurality",
                      ].map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Is the lead leader&apos;s compensation set by the board
                      without their vote?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("compensation_set_by_board", value)
                      }
                      value={form.watch("compensation_set_by_board")}
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Describe any significant leadership conflict in the last 3
                      years and how it was resolved. If none, write
                      &quot;None.&quot;
                    </label>
                    <TextArea
                      maxLength={750}
                      readOnly={readOnly}
                      {...form.register("leadership_conflict_notes")}
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <p
                      className="text-sm font-medium"
                      id="board_confrontation_willingness-label"
                    >
                      Board confrontation willingness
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
                    <div className="flex justify-between text-xs text-[#7088A5]">
                      <span>1 = No mechanism exists</span>
                      <span>5 = Demonstrated history of accountability</span>
                    </div>
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 1) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Are staff required to affirm your doctrinal statement
                      annually?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("doctrinal_affirmation_required", value)
                      }
                      value={form.watch("doctrinal_affirmation_required")}
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      How is the gospel presented in your primary outreach?
                    </label>
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("gospel_presentation")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Syncretism Practice
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("syncretism_practice")}
                    >
                      {[
                        "Never",
                        "Occasionally for relational purposes",
                        "Yes, as part of our model",
                      ].map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Is your ministry&apos;s position on marriage and sexuality
                      publicly stated?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("marriage_sexuality_public", value)
                      }
                      value={form.watch("marriage_sexuality_public")}
                    />
                  </div>
                  {(readOnly || marriageSexualityPublic) && (
                    <div className="space-y-2 md:col-span-2">
                      <label className="text-sm font-medium">
                        Marriage and Sexuality URL
                      </label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("marriage_sexuality_url")}
                      />
                    </div>
                  )}
                  <div className="space-y-2 md:col-span-2">
                    <p
                      className="text-sm font-medium"
                      id="doctrinal_clarity_self_score-label"
                    >
                      Doctrinal clarity self score
                    </p>
                    <RatingInput
                      disabled={readOnly}
                      labelledBy="doctrinal_clarity_self_score-label"
                      name="doctrinal_clarity_self_score"
                      onChange={(value) =>
                        form.setValue("doctrinal_clarity_self_score", value)
                      }
                      value={form.watch("doctrinal_clarity_self_score")}
                    />
                    <div className="flex justify-between text-xs text-[#7088A5]">
                      <span>1 = Not addressed publicly</span>
                      <span>5 = Clearly stated everywhere</span>
                    </div>
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 2) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      How many board members are independent?
                    </label>
                    <TextInput
                      readOnly={readOnly}
                      type="number"
                      {...form.register("independent_board_count", {
                        valueAsNumber: true,
                      })}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Board Meeting Frequency
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("board_meeting_frequency")}
                    >
                      {[
                        "Monthly",
                        "Quarterly",
                        "Semi-annually",
                        "Annually",
                        "Irregularly",
                      ].map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Conflict of Interest Policy
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("conflict_of_interest_policy", value)
                      }
                      value={form.watch("conflict_of_interest_policy")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Whistleblower Policy
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("whistleblower_policy", value)
                      }
                      value={form.watch("whistleblower_policy")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Does the board conduct a formal annual review of the
                      executive director?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("annual_ed_review", value)
                      }
                      value={form.watch("annual_ed_review")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Are any family members of the lead leader on the board?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("family_on_board", value)
                      }
                      value={form.watch("family_on_board")}
                    />
                  </div>
                  {(readOnly || familyOnBoard) && (
                    <div className="space-y-2 md:col-span-2">
                      <label className="text-sm font-medium">
                        Family on Board Relationship
                      </label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("family_on_board_relationship")}
                      />
                    </div>
                  )}
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Describe any board member turnover in the last 3 years and
                      the reason. If none, write &quot;None.&quot;
                    </label>
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("board_turnover_notes")}
                    />
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 3) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Program Expense Percentage
                    </label>
                    <TextInput
                      readOnly={readOnly}
                      type="number"
                      {...form.register("program_expense_pct", {
                        valueAsNumber: true,
                      })}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Overhead Expense Percentage
                    </label>
                    <TextInput
                      readOnly={readOnly}
                      type="number"
                      {...form.register("overhead_expense_pct", {
                        valueAsNumber: true,
                      })}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Reserve Fund Level
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("reserve_fund_level")}
                    >
                      {[
                        "No reserve fund",
                        "Less than 3 months operating",
                        "3–6 months",
                        "6–12 months",
                        "Over 12 months",
                      ].map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Executive Salary Benchmark
                    </label>
                    <SelectInput
                      disabled={readOnly}
                      {...form.register("exec_salary_benchmark")}
                    >
                      {[
                        "Significantly below peer benchmark",
                        "At benchmark",
                        "Above benchmark",
                        "Unknown",
                      ].map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </SelectInput>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Has your organization operated at a deficit in the last 3
                      years?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("recent_deficit", value)
                      }
                      value={form.watch("recent_deficit")}
                    />
                  </div>
                  {(readOnly || recentDeficit) && (
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Deficit Explanation
                      </label>
                      <TextArea
                        maxLength={250}
                        readOnly={readOnly}
                        {...form.register("deficit_explanation")}
                      />
                    </div>
                  )}
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Are donor-restricted funds tracked separately?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("restricted_funds_tracked", value)
                      }
                      value={form.watch("restricted_funds_tracked")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Have restricted funds ever been used for another purpose?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("restricted_funds_misused", value)
                      }
                      value={form.watch("restricted_funds_misused")}
                    />
                  </div>
                  {restrictedFundsMisused ? (
                    <div className="rounded-2xl border border-[#D98C8C] bg-[#FFF1F1] px-4 py-3 text-sm text-[#9B2C2C] md:col-span-2">
                      This will be reviewed carefully by our team. Please
                      explain in the notes field.
                    </div>
                  ) : null}
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Does your organization accept cryptocurrency or non-cash
                      asset donations?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("crypto_policy", value)
                      }
                      value={form.watch("crypto_policy")}
                    />
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 4) && (
                <div className="grid gap-5 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Primary Output Count
                    </label>
                    <TextInput
                      readOnly={readOnly}
                      type="number"
                      {...form.register("primary_output_count", {
                        valueAsNumber: true,
                      })}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Primary Output Unit
                    </label>
                    <TextInput
                      readOnly={readOnly}
                      {...form.register("primary_output_unit")}
                      placeholder="e.g. people discipled"
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Describe your ministry&apos;s theory of change
                    </label>
                    <TextArea
                      maxLength={750}
                      readOnly={readOnly}
                      {...form.register("theory_of_change")}
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      How do you measure spiritual transformation?
                    </label>
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("spiritual_measurement_method")}
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-medium">
                      Share one story of changed life or community impact
                    </label>
                    <TextArea
                      maxLength={1000}
                      readOnly={readOnly}
                      {...form.register("case_study_1")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Has your ministry been evaluated by an independent third
                      party?
                    </label>
                    <RadioGroup
                      disabled={readOnly}
                      onChange={(value) =>
                        form.setValue("third_party_evaluation", value)
                      }
                      value={form.watch("third_party_evaluation")}
                    />
                  </div>
                  <div className="space-y-2">
                    <p
                      className="text-sm font-medium"
                      id="fruit_self_score-label"
                    >
                      Fruit self score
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
                    <div className="flex justify-between text-xs text-[#7088A5]">
                      <span>1 = Outputs unclear or untracked</span>
                      <span>5 = Documented and externally validated</span>
                    </div>
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 5) && (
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
                          readOnly={readOnly}
                          {...form.register(`ref_${index}_name` as const)}
                          placeholder="Name"
                        />
                        <TextInput
                          readOnly={readOnly}
                          {...form.register(`ref_${index}_role` as const)}
                          placeholder="Role"
                        />
                        <TextInput
                          readOnly={readOnly}
                          {...form.register(`ref_${index}_email` as const)}
                          placeholder="Email"
                        />
                        <TextInput
                          readOnly={readOnly}
                          {...form.register(
                            `ref_${index}_relationship` as const,
                          )}
                          placeholder="Relationship"
                        />
                      </div>
                    ))}
                  </div>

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
                          readOnly={readOnly}
                          {...form.register(`partner_${index}_name` as const)}
                          placeholder="Church name"
                        />
                        <TextInput
                          readOnly={readOnly}
                          {...form.register(`partner_${index}_pastor` as const)}
                          placeholder="Pastor name"
                        />
                        <TextInput
                          readOnly={readOnly}
                          {...form.register(
                            `partner_${index}_contact` as const,
                          )}
                          placeholder="Contact"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="grid gap-5 md:grid-cols-2">
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Has your organization received significant negative
                        press in the last 5 years?
                      </label>
                      <RadioGroup
                        disabled={readOnly}
                        onChange={(value) =>
                          form.setValue("negative_press", value)
                        }
                        value={form.watch("negative_press")}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Are you a current member of ECFA or an equivalent
                        accountability body?
                      </label>
                      <RadioGroup
                        disabled={readOnly}
                        onChange={(value) =>
                          form.setValue("ecfa_member", value)
                        }
                        value={form.watch("ecfa_member")}
                      />
                    </div>
                    {(readOnly || negativePress) && (
                      <div className="space-y-2 md:col-span-2">
                        <label className="text-sm font-medium">
                          Negative Press Notes
                        </label>
                        <TextArea
                          readOnly={readOnly}
                          {...form.register("negative_press_notes")}
                        />
                      </div>
                    )}
                    {(readOnly || ecfaMember) && (
                      <>
                        <div className="space-y-2">
                          <label className="text-sm font-medium">
                            Which body?
                          </label>
                          <TextInput
                            readOnly={readOnly}
                            {...form.register("ecfa_body")}
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium">
                            Has your membership ever lapsed or been revoked?
                          </label>
                          <RadioGroup
                            disabled={readOnly}
                            onChange={(value) =>
                              form.setValue("ecfa_lapsed", value)
                            }
                            value={form.watch("ecfa_lapsed")}
                          />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 6) && (
                <div className="space-y-5">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Describe your ministry&apos;s primary strategy in your own
                      words
                    </label>
                    <TextArea
                      maxLength={750}
                      readOnly={readOnly}
                      {...form.register("strategy_description")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      Three Year Plan
                    </label>
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("three_year_plan")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      How would outside funding change your model?
                    </label>
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("funding_impact")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">
                      What would you stop doing if funding were reduced by 50%?
                    </label>
                    <TextArea
                      maxLength={500}
                      readOnly={readOnly}
                      {...form.register("funding_reduction_response")}
                    />
                  </div>
                  <div className="space-y-2">
                    <p
                      className="text-sm font-medium"
                      id="strategic_clarity_self_score-label"
                    >
                      Strategic clarity self score
                    </p>
                    <RatingInput
                      disabled={readOnly}
                      labelledBy="strategic_clarity_self_score-label"
                      name="strategic_clarity_self_score"
                      onChange={(value) =>
                        form.setValue("strategic_clarity_self_score", value)
                      }
                      value={form.watch("strategic_clarity_self_score")}
                    />
                    <div className="flex justify-between text-xs text-[#7088A5]">
                      <span>1 = Reactive</span>
                      <span>
                        5 = Written plan, board-approved, reviewed annually
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {(readOnly || currentStep === 7) && (
                <div className="space-y-6">
                  <div className="grid gap-5 md:grid-cols-2">
                    {vettingDocumentTypes.map((field) =>
                      renderDocumentField(field),
                    )}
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
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Signatory Name
                      </label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("signatory_name")}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">
                        Signatory Title
                      </label>
                      <TextInput
                        readOnly={readOnly}
                        {...form.register("signatory_title")}
                      />
                    </div>
                    <div className="space-y-2 md:col-span-2">
                      <label className="text-sm font-medium">Signed At</label>
                      <TextInput readOnly {...form.register("signed_at")} />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {!readOnly ? (
              <StepErrorSummary
                errors={stepErrors}
                onSelect={(field) =>
                  form.setFocus(field as FieldPath<VettingFormValues>)
                }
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
                      {isPending ? "Submitting..." : "Submit Vetting"}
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

import { loadVettingDraft } from "@/app/actions/vetting";
import { resolveResumeStep } from "@/lib/vetting-resume";
import { VettingForm } from "@/components/forms/vetting-form";
import { MinistryNav } from "@/components/portal/ministry-nav";
import Link from "next/link";

import { Button } from "@/components/ui/button";

// Submitting the Complete Application starts the evaluation run, retrying for
// up to about half a minute if it cannot be reached (lib/evaluation-run.ts).
export const maxDuration = 60;

export default async function ApplicationPage() {
  const draft = await loadVettingDraft();

  if (draft.applicationStatus !== "inquiry_approved" && !draft.readOnly) {
    return (
      <main className="min-h-screen bg-[#F9F6F0] px-6 py-10">
        <div className="mx-auto max-w-6xl space-y-8">
          <MinistryNav
            active="vetting"
            canPreview={draft.canPreview}
            currentViewMode={draft.currentViewMode}
          />
          <div className="mx-auto max-w-3xl rounded-[32px] border border-[#D8D1C3] bg-white px-8 py-12 text-center shadow-[0_25px_80px_rgba(26,68,128,0.08)]">
            <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
              Complete Application
            </p>
            <h1
              className="mt-6 text-5xl leading-tight text-[#1A4480]"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              This form is locked.
            </h1>
            <p className="mt-6 text-lg leading-8 text-[#4F6357]">
              This form will be unlocked once your inquiry has been approved.
            </p>
            <div className="mt-8">
              <Button
                asChild
                className="bg-[#1A4480] text-white hover:bg-[#2A5FA0]"
              >
                <Link href="/portal">Back to portal</Link>
              </Button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <VettingForm
      applicationId={draft.applicationId}
      applicationStatus={draft.applicationStatus}
      canPreview={draft.canPreview}
      currentViewMode={draft.currentViewMode}
      initialStep={resolveResumeStep(draft.initialValues)}
      initialValues={draft.initialValues}
      inquiryContext={draft.inquiryContext}
      organizationId={draft.organizationId}
      readOnly={draft.readOnly}
      submittedAt={draft.submittedAt}
      uploadedDocuments={draft.uploadedDocuments}
    />
  );
}

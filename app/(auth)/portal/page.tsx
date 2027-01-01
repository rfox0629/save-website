import Link from "next/link";

import { MinistryNav } from "@/components/portal/ministry-nav";
import { Button } from "@/components/ui/button";
import { ASSESSMENT_STAGES } from "@/lib/assessment-stages";
import { isInquiryUnsubmitted, requireMinistryContext } from "@/lib/ministry";
import { formatDay } from "@/lib/validity";

type PortalPageProps = {
  searchParams?: {
    welcome?: string;
  };
};

function TimelineStep({
  isComplete,
  isCurrent,
  isLast,
  label,
}: {
  isComplete: boolean;
  isCurrent: boolean;
  isLast: boolean;
  label: string;
}) {
  return (
    <div className="relative min-w-[170px] flex-1">
      {!isLast ? (
        <div className="absolute left-[calc(50%+1.5rem)] right-[-50%] top-6 h-[2px] bg-[#D7D0C3]" />
      ) : null}

      <div className="relative z-10 flex flex-col items-center text-center">
        {isComplete ? (
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#2F7A53] text-sm font-bold text-white shadow-[0_12px_32px_rgba(47,122,83,0.24)]">
            ✓
          </div>
        ) : isCurrent ? (
          <div className="relative flex h-12 w-12 items-center justify-center rounded-full border border-[#C09A45] bg-[#FFF8E8]">
            <span className="absolute inline-flex h-12 w-12 animate-ping rounded-full bg-[#C09A45]/20" />
            <span className="relative h-4 w-4 rounded-full bg-[#C09A45]" />
          </div>
        ) : (
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#CFC7B8] bg-white">
            <span className="h-3 w-3 rounded-full border border-[#CFC7B8] bg-transparent" />
          </div>
        )}

        <p
          className={`mt-4 max-w-[150px] text-sm font-semibold leading-5 ${
            isCurrent ? "text-[#1A4480]" : "text-[#7088A5]"
          }`}
        >
          {label}
        </p>
      </div>
    </div>
  );
}

export default async function PortalPage({ searchParams }: PortalPageProps) {
  const {
    application,
    canPreview,
    currentViewMode,
    documents,
    inquiry,
    latestInquiryDecline,
    latestInquiryRequest,
    organization,
    publishedBrief,
    stage,
  } = await requireMinistryContext();
  const status = application?.status ?? "inquiry_submitted";
  const showWelcome = searchParams?.welcome === "1";

  const inquiryUnsubmitted = isInquiryUnsubmitted(
    application?.status ?? null,
    inquiry,
  );

  const statusContent = (() => {
    // A new account starts here: nothing is under review until the inquiry
    // has been submitted.
    if (inquiryUnsubmitted) {
      const label = inquiry ? "Continue your inquiry" : "Start your inquiry";

      return {
        action: (
          <Button
            asChild
            className="bg-[#1A4480] text-white hover:bg-[#2A5FA0]"
          >
            <Link href="/portal/inquiry">{label}</Link>
          </Button>
        ),
        body: "Your first step is a short inquiry about your ministry. Once you submit it, SAVE reviews it and replies within 5 business days.",
        title: inquiry ? "Finish your inquiry" : "Start your inquiry",
      };
    }

    if (status === "inquiry_submitted") {
      return {
        action: null,
        body: "Your inquiry is under review. An update will be sent within 5 business days.",
        title: "Inquiry under review",
      };
    }

    if (status === "inquiry_approved") {
      return {
        action: (
          <Button
            asChild
            className="bg-[#1A4480] text-white hover:bg-[#2A5FA0]"
          >
            <Link href="/portal/application">Open Complete Application</Link>
          </Button>
        ),
        body: "SAVE has reviewed your inquiry and invited a full assessment. Your Complete Application is now available.",
        title: "Next step available",
      };
    }

    if (status === "more_info_requested") {
      return {
        action: (
          <div className="space-y-4">
            {latestInquiryRequest?.message ? (
              <p className="rounded-2xl bg-[#FFF8E8] px-4 py-3 text-sm leading-7 text-[#6C5A2F]">
                {latestInquiryRequest.message}
              </p>
            ) : null}
            <Button
              asChild
              className="bg-[#1A4480] text-white hover:bg-[#2A5FA0]"
            >
              <Link href="/portal/inquiry">Update your inquiry</Link>
            </Button>
          </div>
        ),
        body: "SAVE has asked for more information before reviewing your inquiry. Update your answers and submit again.",
        title: "More information requested",
      };
    }

    if (status === "inquiry_rejected") {
      return {
        // The deliberate ministry-facing explanation, when SAVE wrote one.
        // Internal reviewer reasoning is never shown here.
        action: latestInquiryDecline?.message ? (
          <p className="rounded-2xl bg-[#FFF8E8] px-4 py-3 text-sm leading-7 text-[#6C5A2F]">
            {latestInquiryDecline.message}
          </p>
        ) : null,
        body: "SAVE is not taking this inquiry into assessment at this time. This is not a completed SAVE assessment, and no assessment result has been recorded for your ministry.",
        title: "Inquiry decision",
      };
    }

    if (status === "vetting_submitted") {
      return {
        action: null,
        body: "Thank you. Your Complete Application has been submitted. Next comes Voice Alignment, where SAVE hears confidentially from your staff, board members and partners.",
        title: "Complete Application submitted",
      };
    }

    if (status === "under_review") {
      return {
        action: null,
        body: "SAVE reviewers are assessing the evidence, running external checks and arranging time with your leadership. A SAVE Brief needs the approval of a second, independent reviewer before any decision.",
        title: "Assessment in progress",
      };
    }

    if (status === "approved") {
      return {
        action: publishedBrief ? (
          <Button
            asChild
            className="bg-[#1A4480] text-white hover:bg-[#2A5FA0]"
          >
            <Link href={`/brief/${publishedBrief.slug}`}>
              View the public summary
            </Link>
          </Button>
        ) : null,
        body: publishedBrief
          ? `SAVE assessed your ministry on ${formatDay(publishedBrief.validity.assessedOn)} and has published your SAVE Brief. ${
              publishedBrief.validity.status === "review_due"
                ? "It is now due for review, and SAVE will contact you."
                : `It is next due for review on ${formatDay(publishedBrief.validity.nextReviewOn)}, and SAVE will contact you then.`
            }`
          : "SAVE has completed its assessment and recorded its decision. Donors cannot see a SAVE Brief for your ministry at the moment.",
        title: "Assessment complete",
      };
    }

    if (status === "declined") {
      return {
        action: application?.decision_notes ? (
          <div className="rounded-2xl bg-[#FFF8E8] px-4 py-3 text-sm leading-7 text-[#6C5A2F]">
            <p className="font-semibold">Why SAVE decided this</p>
            <p>{application.decision_notes}</p>
          </div>
        ) : null,
        body: `${
          application?.decision_date
            ? `On ${formatDay(application.decision_date.slice(0, 10))} SAVE`
            : "SAVE"
        } decided not to complete an assessment of your ministry. This is not an assessment result, and it is not a Not Recommended rating: SAVE has published no Brief about your ministry. Only you and SAVE can read this notice.`,
        title: "Application declined",
      };
    }

    return {
      action: null,
      body: "Track your application here as it moves through each SAVE milestone.",
      title: "Application overview",
    };
  })();

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-6 py-10 text-[#1A4480]">
      <div className="mx-auto max-w-6xl space-y-8">
        <MinistryNav
          active="overview"
          canPreview={canPreview}
          currentViewMode={currentViewMode}
        />

        {showWelcome ? (
          <section className="rounded-[28px] border border-[#B8D2EE] bg-[#E8F0FA] px-6 py-5 text-[#1A4480]">
            <p className="text-sm font-semibold uppercase tracking-[0.25em] text-[#2F7A53]">
              Welcome
            </p>
            <p className="mt-2 text-base leading-7">
              Your ministry account is ready. Start with the inquiry below: SAVE
              reviews it before the Complete Application opens.
            </p>
          </section>
        ) : null}

        <section className="rounded-[32px] border border-[#D8D1C3] bg-[linear-gradient(135deg,#FFFDF8_0%,#F4EFE4_100%)] p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)] md:p-10">
          <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
            Ministry Portal
          </p>
          <h1
            className="mt-4 text-4xl leading-tight md:text-5xl"
            style={{ fontFamily: "var(--font-auth-serif)" }}
          >
            Welcome, {organization.legal_name}
          </h1>
          <p className="mt-4 max-w-3xl text-base leading-8 text-[#4F6357]">
            This is your SAVE home base. Track your application timeline, review
            your status, and manage the documents you&apos;ve already submitted.
          </p>
        </section>

        <section className="rounded-[32px] border border-[#D8D1C3] bg-white p-6 shadow-[0_20px_60px_rgba(26,68,128,0.07)] md:p-8">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-[#7088A5]">
            Your assessment
          </p>
          <div className="mt-8 overflow-x-auto pb-2">
            <div className="flex min-w-[980px] items-start gap-0">
              {ASSESSMENT_STAGES.map((assessmentStage, index) => (
                <TimelineStep
                  isComplete={stage.completed.includes(assessmentStage.id)}
                  isCurrent={
                    !stage.stopped && stage.current === assessmentStage.id
                  }
                  isLast={index === ASSESSMENT_STAGES.length - 1}
                  key={assessmentStage.id}
                  label={`${assessmentStage.number}. ${assessmentStage.name}`}
                />
              ))}
            </div>
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
          <div className="rounded-[32px] border border-[#D8D1C3] bg-white p-8 shadow-[0_20px_60px_rgba(26,68,128,0.07)]">
            <p className="text-sm font-semibold uppercase tracking-[0.3em] text-[#7088A5]">
              Status
            </p>
            <h2
              className="mt-4 text-3xl"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              {statusContent.title}
            </h2>
            <p className="mt-4 max-w-2xl text-base leading-8 text-[#4F6357]">
              {statusContent.body}
            </p>

            {statusContent.action ? (
              <div className="mt-6">{statusContent.action}</div>
            ) : null}
          </div>

          <div className="rounded-[32px] border border-[#D8D1C3] bg-[#FFFDF8] p-8 shadow-[0_20px_60px_rgba(26,68,128,0.07)]">
            <p className="text-sm font-semibold uppercase tracking-[0.3em] text-[#7088A5]">
              Quick Links
            </p>
            <div className="mt-6 grid gap-3">
              <Link
                className="rounded-2xl border border-[#D8D1C3] px-5 py-4 text-sm font-semibold text-[#1A4480] transition hover:bg-[#F4EFE4]"
                href="/portal"
              >
                Overview
              </Link>
              <Link
                className="rounded-2xl border border-[#D8D1C3] px-5 py-4 text-sm font-semibold text-[#1A4480] transition hover:bg-[#F4EFE4]"
                href="/portal/inquiry"
              >
                Inquiry
              </Link>
              <Link
                className="rounded-2xl border border-[#D8D1C3] px-5 py-4 text-sm font-semibold text-[#1A4480] transition hover:bg-[#F4EFE4]"
                href="/portal/application"
              >
                Complete Application
              </Link>
              <Link
                className="rounded-2xl border border-[#D8D1C3] px-5 py-4 text-sm font-semibold text-[#1A4480] transition hover:bg-[#F4EFE4]"
                href="/portal/documents"
              >
                Documents
              </Link>
            </div>
          </div>
        </section>

        <section className="rounded-[32px] border border-[#D8D1C3] bg-white shadow-[0_20px_60px_rgba(26,68,128,0.07)]">
          <div className="border-b border-[#E5DED1] px-8 py-6">
            <p className="text-sm font-semibold uppercase tracking-[0.3em] text-[#7088A5]">
              Documents
            </p>
            <h2
              className="mt-3 text-3xl"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              Uploaded files
            </h2>
            <p className="mt-3 text-base leading-8 text-[#4F6357]">
              Review the materials currently attached to your application.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-[#E5DED1] bg-[#FFFDF8] text-[#7088A5]">
                <tr>
                  <th className="px-8 py-4 font-semibold">Name</th>
                  <th className="px-8 py-4 font-semibold">Type</th>
                  <th className="px-8 py-4 font-semibold">Upload Date</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((document) => (
                  <tr className="border-b border-[#F0EBE0]" key={document.id}>
                    <td className="px-8 py-5">
                      {document.signedUrl ? (
                        <a
                          className="font-medium text-[#1A4480] underline-offset-4 hover:underline"
                          href={document.signedUrl}
                          rel="noreferrer"
                          target="_blank"
                        >
                          {document.file_name}
                        </a>
                      ) : (
                        <span className="font-medium text-[#1A4480]">
                          {document.file_name}
                        </span>
                      )}
                    </td>
                    <td className="px-8 py-5 text-[#4F6357]">
                      {document.document_type}
                    </td>
                    <td className="px-8 py-5 text-[#4F6357]">
                      {new Date(document.uploaded_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))}

                {documents.length === 0 ? (
                  <tr>
                    <td
                      className="px-8 py-10 text-center text-[#7C8C82]"
                      colSpan={3}
                    >
                      No documents uploaded yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}

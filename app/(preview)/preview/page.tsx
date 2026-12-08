import Link from "next/link";
import { notFound } from "next/navigation";

import { DemonstrationNotice } from "@/components/preview/preview-parts";
import { formatAsOf } from "@/lib/preview-demonstration";
import { DEMONSTRATION_SLUG } from "@/lib/preview-view-model";
import { loadPublicPreview } from "@/lib/public-preview";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const PORTALS = [
  { key: "ministry", label: "Ministry Portal" },
  { key: "staff", label: "Staff Portal" },
  { key: "donor", label: "Donor Portal" },
] as const;

const DEMO_TOURS = [
  { href: "/preview/demo/ministry?view=application", label: "Complete Application" },
  { href: "/preview/demo/staff?view=scoring", label: "Evaluation and scoring" },
  { href: "/preview/demo/staff?view=brief", label: "SAVE Brief editor" },
  { href: "/preview/demo/staff?view=approval", label: "Approval and decision" },
  {
    href: `/preview/demo/donor?view=brief&slug=${DEMONSTRATION_SLUG}`,
    label: "The SAVE Brief a donor reads",
  },
];

function PortalLinks({ stage }: { stage: "current" | "demo" }) {
  return (
    <div className="mt-5 flex flex-wrap gap-2">
      {PORTALS.map((portal) => (
        <Link
          aria-label={`${portal.label}, ${stage === "current" ? "current stage" : "completed experience"}`}
          className="inline-flex rounded-full bg-[#1A4480] px-4 py-2 text-sm font-semibold text-white"
          href={`/preview/${stage}/${portal.key}`}
          key={portal.key}
        >
          {portal.label}
        </Link>
      ))}
    </div>
  );
}

/** /preview: the starting point, offering the two states of the preview. */
export default async function PublicPreviewHome() {
  const preview = await loadPublicPreview();
  if (!preview) {
    notFound();
  }

  const name = preview.subject.organization.legal_name;
  const current = preview.demo.current_stage;

  return (
    <main className="min-h-screen px-4 py-8 md:px-6 md:py-12">
      <div className="mx-auto max-w-6xl space-y-8">
        <section className="rounded-[32px] border border-[#D8D1C3] bg-[linear-gradient(135deg,#FFFDF8_0%,#F4EFE4_100%)] p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)] md:p-10">
          <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
            The SAVE Standard · Preview
          </p>
          <h1
            className="mt-4 text-3xl leading-tight md:text-5xl"
            style={{ fontFamily: "var(--font-auth-serif)" }}
          >
            {name} and the SAVE assessment
          </h1>
          <p className="mt-4 max-w-3xl text-base leading-8 text-[#4F6357]">
            The real SAVE screens, as the ministry, SAVE staff and donors each
            see them, in two states. No sign-in is needed, and nothing you do
            here changes anything.
          </p>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          {current ? (
            <section
              className="flex flex-col rounded-[28px] border border-[#1A4480]/30 bg-white p-6 shadow-[0_20px_60px_rgba(26,68,128,0.07)] md:p-8"
              data-testid="stage-card-current"
            >
              <p className="text-xs font-semibold uppercase tracking-[0.25em] text-[#2A5FA0]">
                Verified {formatAsOf(current.as_of)}
              </p>
              <h2
                className="mt-2 text-2xl"
                style={{ fontFamily: "var(--font-auth-serif)" }}
              >
                Current stage
              </h2>
              <p className="mt-2 text-sm font-semibold text-[#1A4480]">
                {current.status}
              </p>
              <p className="mt-2 flex-1 text-sm leading-6 text-[#4F6357]">
                Where {name} really stands: what SAVE has on file, what is
                still outstanding and who must provide it. Nothing is
                simulated, and nothing has been submitted, scored or approved.
              </p>
              <PortalLinks stage="current" />
            </section>
          ) : null}

          <section
            className="flex flex-col rounded-[28px] border border-[#7f1d1d]/25 bg-white p-6 shadow-[0_20px_60px_rgba(26,68,128,0.07)] md:p-8"
            data-testid="stage-card-demo"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-[#7f1d1d]">
              Demonstration only
            </p>
            <h2
              className="mt-2 text-2xl"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              Completed experience
            </h2>
            <p className="mt-2 flex-1 text-sm leading-6 text-[#4F6357]">
              The whole process carried through with illustrative results: a
              scored assessment, findings, a SAVE Brief, a simulated independent
              approval and the donor experience. Not an official SAVE
              assessment: SAVE has not assessed or approved {name}.
            </p>
            <ul className="mt-4 space-y-1.5 text-sm">
              {DEMO_TOURS.map((tour) => (
                <li key={tour.href}>
                  <Link
                    className="text-[#1A4480] underline underline-offset-4"
                    href={tour.href}
                  >
                    {tour.label}
                  </Link>
                </li>
              ))}
            </ul>
            <PortalLinks stage="demo" />
          </section>
        </div>

        <DemonstrationNotice />

        <section className="rounded-[28px] border border-[#D8D1C3] bg-[#FFFDF8] p-6 text-sm leading-7 text-[#344054] md:p-8">
          <h2
            className="text-xl text-[#1A4480]"
            style={{ fontFamily: "var(--font-auth-serif)" }}
          >
            What is real and what is simulated
          </h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>
              <strong>Verified from source:</strong> public registration facts
              about {name}, each with the document it came from.
            </li>
            <li>
              <strong>Pending:</strong> answers only the ministry, its board or
              its accountants can give, left open rather than guessed.
            </li>
            <li>
              <strong>Demonstration only:</strong> in the completed experience,
              every score, finding, recommendation, approval, decision and the
              Brief itself.
            </li>
            <li>
              Confidential documents, financial records, personnel details and
              private responses are not part of this preview.
            </li>
          </ul>
        </section>
      </div>
    </main>
  );
}

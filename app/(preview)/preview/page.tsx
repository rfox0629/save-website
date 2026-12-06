import Link from "next/link";
import { notFound } from "next/navigation";

import { PerspectiveSwitcher } from "@/components/preview/perspective-switcher";
import { DemonstrationNotice } from "@/components/preview/preview-parts";
import { loadPublicPreview } from "@/lib/public-preview";
import { DEMONSTRATION_SLUG } from "@/lib/preview-view-model";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const TOURS = [
  {
    description:
      "Where the assessment stands, the inquiry and Complete Application, documents, findings and the roadmap.",
    href: "/preview/ministry",
    links: [
      { href: "/preview/ministry?view=inquiry", label: "Inquiry" },
      { href: "/preview/ministry?view=application", label: "Complete Application" },
      { href: "/preview/ministry?view=progress", label: "Assessment progress" },
      { href: "/preview/ministry?view=findings", label: "Findings and recommendations" },
    ],
    title: "Ministry Portal",
  },
  {
    description:
      "The queue, the application review, scoring, reviewer notes, the Brief editor, and approval through to a decision.",
    href: "/preview/staff",
    links: [
      { href: "/preview/staff?view=queue", label: "Application queue" },
      { href: "/preview/staff?view=scoring", label: "Evaluation and scoring" },
      { href: "/preview/staff?view=brief", label: "SAVE Brief editor" },
      { href: "/preview/staff?view=approval", label: "Approval and decision" },
    ],
    title: "Staff Portal",
  },
  {
    description:
      "What a donor sees: the library, the ministry's profile, strengths and cautions, and the SAVE Brief.",
    href: "/preview/donor",
    links: [
      { href: "/preview/donor?view=ministry", label: "Ministry profile" },
      {
        href: `/preview/donor?view=brief&slug=${DEMONSTRATION_SLUG}`,
        label: "SAVE Brief",
      },
    ],
    title: "Donor Portal",
  },
];

/** /preview: the starting point of the public demonstration. */
export default async function PublicPreviewHome() {
  const preview = await loadPublicPreview();
  if (!preview) {
    notFound();
  }

  const name = preview.subject.organization.legal_name;

  return (
    <>
      <PerspectiveSwitcher active={null} organizationName={name} />
      <main className="min-h-screen px-4 py-8 md:px-6 md:py-12">
        <div className="mx-auto max-w-6xl space-y-8">
          <section className="rounded-[32px] border border-[#D8D1C3] bg-[linear-gradient(135deg,#FFFDF8_0%,#F4EFE4_100%)] p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)] md:p-10">
            <p className="text-sm font-semibold uppercase tracking-[0.35em] text-[#7088A5]">
              The SAVE Standard · Demonstration
            </p>
            <h1
              className="mt-4 text-3xl leading-tight md:text-5xl"
              style={{ fontFamily: "var(--font-auth-serif)" }}
            >
              One ministry, through the whole SAVE assessment
            </h1>
            <p className="mt-4 max-w-3xl text-base leading-8 text-[#4F6357]">
              Follow {name} from its application through the assessment, the
              SAVE Brief, a simulated approval and its presentation to donors,
              as the ministry, SAVE staff and donors each see it. These are the
              real SAVE screens; no sign-in is needed, and nothing you do here
              changes anything.
            </p>
          </section>

          <DemonstrationNotice />

          <div className="grid gap-6 lg:grid-cols-3">
            {TOURS.map((tour) => (
              <section
                className="flex flex-col rounded-[28px] border border-[#D8D1C3] bg-white p-6 shadow-[0_20px_60px_rgba(26,68,128,0.07)]"
                key={tour.href}
              >
                <h2
                  className="text-2xl"
                  style={{ fontFamily: "var(--font-auth-serif)" }}
                >
                  {tour.title}
                </h2>
                <p className="mt-2 flex-1 text-sm leading-6 text-[#4F6357]">
                  {tour.description}
                </p>
                <ul className="mt-4 space-y-1.5 text-sm">
                  {tour.links.map((link) => (
                    <li key={link.href}>
                      <Link className="text-[#1A4480] underline underline-offset-4" href={link.href}>
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
                <Link
                  className="mt-5 inline-flex justify-center rounded-full bg-[#1A4480] px-5 py-2.5 text-sm font-semibold text-white"
                  href={tour.href}
                >
                  Open the {tour.title}
                </Link>
              </section>
            ))}
          </div>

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
                <strong>Pending:</strong> answers only the ministry can give,
                left open rather than guessed.
              </li>
              <li>
                <strong>Demonstration only:</strong> every score, finding,
                recommendation, approval, decision and the Brief itself. SAVE
                has not assessed or approved {name}.
              </li>
              <li>
                Confidential documents, financial records, personnel details and
                private responses are not part of this demonstration.
              </li>
            </ul>
          </section>
        </div>
      </main>
    </>
  );
}

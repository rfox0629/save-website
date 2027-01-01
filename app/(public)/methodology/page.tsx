import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import {
  ASSESSMENT_STAGES,
  ONGOING_ACCOUNTABILITY,
} from "@/lib/assessment-stages";
import { EVIDENCE_CLASSES } from "@/lib/evidence-classes";
import { SCORE_BANDS } from "@/lib/recommendation-thresholds";
import { CATEGORY_MAX_POINTS } from "@/lib/score-override";

export const metadata: Metadata = {
  description:
    "How SAVE assesses a ministry: the five stages, the scoring framework, the four recommendation levels, independent approval, reassessment and the limits of an assessment.",
  title: "Methodology",
};

const CATEGORY_NAMES: Record<keyof typeof CATEGORY_MAX_POINTS, string> = {
  doctrine: "Doctrine",
  external: "External signals",
  financial: "Financial stewardship",
  fruit: "Fruit and effectiveness",
  governance: "Governance",
  leadership: "Leadership",
};

const CATEGORY_ORDER = [
  "leadership",
  "doctrine",
  "governance",
  "financial",
  "fruit",
  "external",
] as const;

const LIMITATIONS = [
  "A SAVE Brief is an assessment at a point in time. It is not a certification, an endorsement of every program, an audit, or a guarantee of future conduct or results.",
  "Much of what SAVE reviews is provided by the ministry. SAVE says which evidence is self-reported and which is documented, and it does not describe a self-reported answer as independently verified.",
  "SAVE does not rank ministries against one another and is not a directory of every ministry it has spoken with.",
  "The score informs the reviewers' judgment; it never replaces it. The official recommendation is the one in the approved SAVE Brief.",
  "Donors should use a SAVE Brief alongside their own prayer, relationships and discernment.",
];

function Eyebrow({ children }: { children: string }) {
  return (
    <div className="inline-flex rounded-full bg-[#E8F0FA] px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#2A5FA0]">
      {children}
    </div>
  );
}

function Section({
  children,
  eyebrow,
  title,
  tone = "light",
}: {
  children: ReactNode;
  eyebrow: string;
  title: string;
  tone?: "light" | "warm";
}) {
  return (
    <section
      className={`px-6 py-16 md:px-[52px] md:py-20 ${
        tone === "warm" ? "bg-[#F0EBE0]" : ""
      }`}
    >
      <div className="mx-auto max-w-5xl">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h2 className="font-public-serif mt-5 text-[30px] text-[#1A4480] md:text-[40px]">
          {title}
        </h2>
        <div className="mt-8">{children}</div>
      </div>
    </section>
  );
}

export default function MethodologyPage() {
  const totalPoints = CATEGORY_ORDER.reduce(
    (sum, category) => sum + CATEGORY_MAX_POINTS[category],
    0,
  );

  return (
    <main className="bg-[#F9F6F0] pt-[68px] text-[#0E2E5C]">
      <section className="bg-[#FEFCF8] px-6 py-20 md:px-[52px] md:py-24">
        <div className="mx-auto max-w-5xl text-center">
          <Eyebrow>Methodology</Eyebrow>
          <h1 className="font-public-serif mx-auto mt-6 max-w-[820px] text-[38px] font-medium leading-[1.08] text-[#1A4480] md:text-[58px]">
            How SAVE assesses a ministry
          </h1>
          <p className="mx-auto mt-6 max-w-[720px] text-[17px] leading-[1.9] text-[#3D5576]">
            SAVE is an independent ministry assessment and donor discernment
            platform. Qualified reviewers assess each ministry against one
            published standard, and a second, independent reviewer must approve
            the result before donors see it. AI helps SAVE staff organize
            information; people make every judgment.
          </p>
        </div>
      </section>

      <Section eyebrow="Process" title="Five stages">
        <ol className="grid gap-4">
          {ASSESSMENT_STAGES.map((stage) => (
            <li
              className="rounded-[24px] border border-[rgba(26,68,128,0.1)] bg-white p-6"
              key={stage.id}
            >
              <div className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#2A5FA0]">
                Stage {stage.number}
              </div>
              <div className="font-public-serif mt-1 text-[22px] text-[#1A4480]">
                {stage.name}
              </div>
              <p className="mt-2 text-[15px] leading-[1.8] text-[#3D5576]">
                {stage.summary}
              </p>
            </li>
          ))}
          <li className="rounded-[24px] border border-dashed border-[rgba(26,68,128,0.25)] p-6">
            <div className="font-public-serif text-[22px] text-[#1A4480]">
              Then: {ONGOING_ACCOUNTABILITY.name}
            </div>
            <p className="mt-2 text-[15px] leading-[1.8] text-[#3D5576]">
              {ONGOING_ACCOUNTABILITY.summary}
            </p>
          </li>
        </ol>
      </Section>

      <Section eyebrow="Scoring" title="The scoring framework" tone="warm">
        <p className="max-w-[760px] text-[16px] leading-[1.9] text-[#3D5576]">
          Reviewers apply a {totalPoints}-point framework across six areas. The
          score is calculated the same way for every ministry, from the evidence
          on record. It informs the reviewers; it does not decide.
        </p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CATEGORY_ORDER.map((category) => (
            <div
              className="flex items-baseline justify-between rounded-2xl bg-white px-5 py-4"
              key={category}
            >
              <span className="text-[15px] text-[#1A4480]">
                {CATEGORY_NAMES[category]}
              </span>
              <span className="text-[15px] font-semibold text-[#2A5FA0]">
                {CATEGORY_MAX_POINTS[category]} points
              </span>
            </div>
          ))}
        </div>
        <p className="mt-6 max-w-[760px] text-[15px] leading-[1.8] text-[#3D5576]">
          Some findings stop the scoring and must be resolved by reviewers
          before any recommendation: a revoked IRS tax-exempt status, misuse of
          restricted funds, or a gospel presented as faith plus works.
        </p>
      </Section>

      <Section eyebrow="Recommendation" title="Four recommendation levels">
        <div className="grid gap-3 sm:grid-cols-2">
          {SCORE_BANDS.map((band) => (
            <div
              className="rounded-2xl border border-[rgba(26,68,128,0.1)] bg-white px-5 py-4"
              key={band.level}
            >
              <div className="font-public-serif text-[20px] text-[#1A4480]">
                {band.level}
              </div>
              <div className="mt-1 text-[14px] text-[#3D5576]">
                Score indicates: {band.range}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-6 max-w-[760px] text-[15px] leading-[1.8] text-[#3D5576]">
          The score indicates a level, and reviewers decide it. When reviewers
          give a different level from the one the score indicates, they must
          record why, and the second reviewer must approve that reason. Strongly
          Recommended also requires SAVE to have spent time in person with the
          ministry&apos;s leadership, or a documented exception.
        </p>
      </Section>

      <Section
        eyebrow="Evidence"
        title="Where each finding comes from"
        tone="warm"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(EVIDENCE_CLASSES).map(([key, evidence]) => (
            <div className="rounded-2xl bg-white px-5 py-4" key={key}>
              <div className="text-[16px] font-semibold text-[#1A4480]">
                {evidence.label}
              </div>
              <p className="mt-1 text-[14px] leading-[1.7] text-[#3D5576]">
                {evidence.description}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-6 max-w-[760px] text-[15px] leading-[1.8] text-[#3D5576]">
          The documents, financial records and individual Voice Alignment
          responses SAVE reviews stay confidential. A SAVE Brief reports
          SAVE&apos;s conclusions, not the underlying evidence.
        </p>
      </Section>

      <Section eyebrow="Independence" title="Independent approval">
        <ul className="grid max-w-[760px] gap-3 text-[15px] leading-[1.8] text-[#3D5576]">
          <li>
            One reviewer writes the SAVE Brief. A second reviewer, who did not
            write it, must approve it. The system enforces that they are
            different people.
          </li>
          <li>
            No one affiliated with a ministry, whether as founder, staff, board
            member, family or through a financial tie, may author, review,
            approve or decide its assessment.
          </li>
          <li>
            A Brief is published only after approval and a recorded formal
            decision. A material change after approval withdraws the approval
            and the Brief until it is approved again.
          </li>
          <li>
            SAVE may decline an application it has received without completing
            an assessment. That takes written reasons and the approval of a
            second, independent reviewer. The ministry is told privately, and
            donors see nothing. It is not a rating: Not Recommended is the
            result of a completed assessment, and is published like any other.
          </li>
          <li>
            AI never declines an application, approves an assessment, sets the
            official recommendation or publishes a Brief.
          </li>
        </ul>
      </Section>

      <Section eyebrow="Over time" title="Reassessment" tone="warm">
        <p className="max-w-[760px] text-[15px] leading-[1.8] text-[#3D5576]">
          A SAVE Brief is valid for twelve months from SAVE&apos;s decision. For
          the following ninety days it is marked Review Due. If it has not been
          reassessed and approved by then, it is withdrawn. Material concerns
          that arise at any time prompt an earlier review. Each Brief shows when
          it was assessed and when it is next due for review.
        </p>
        <p className="mt-4 max-w-[760px] text-[15px] leading-[1.8] text-[#3D5576]">
          Anyone can read the public summary of a published Brief. The full
          Brief is for registered donors.
        </p>
      </Section>

      <Section eyebrow="Limits" title="What a SAVE Brief is not">
        <ul className="grid max-w-[760px] list-disc gap-3 pl-5 text-[15px] leading-[1.8] text-[#3D5576]">
          {LIMITATIONS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className="mt-8 text-[15px] text-[#3D5576]">
          Questions about the methodology?{" "}
          <Link className="text-[#2A5FA0] underline" href="/about">
            About SAVE
          </Link>
        </p>
      </Section>
    </main>
  );
}

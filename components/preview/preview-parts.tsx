import { Badge, type BadgeTone } from "@/components/save/primitives";
import type {
  Demonstration,
  DemonstrationFactState,
} from "@/lib/preview-demonstration";
import type { PreviewSubject } from "@/lib/preview-view-model";

/**
 * Where the ministry really stands. The public preview simulates the whole
 * lifecycle, so it states the real position in words; a Platform Preview link
 * reads the real application's status.
 */
export function realStatusLabel(
  preview: PreviewSubject,
  demo: Demonstration | null,
) {
  return demo?.real_status ?? preview.application?.status ?? "No application";
}

/** Above every simulated score, recommendation and Brief. */
export function DemonstrationNotice() {
  return (
    <div
      className="rounded-[24px] border border-[#7f1d1d]/25 bg-[#7f1d1d]/[0.06] px-5 py-4 text-sm leading-6 text-[#5c1414]"
      data-demo-label=""
    >
      <p className="text-base font-bold">
        Demonstration — Not an Official SAVE Assessment.
      </p>
      <p>
        No score, recommendation, approval, decision or Brief shown here is a
        real SAVE result. Real donors see a ministry only after an independent
        author and a different second reviewer approve its Brief, SAVE records
        a decision, and the founder authorises publication.
      </p>
    </div>
  );
}

const FACT_STATE: Record<
  DemonstrationFactState,
  { label: string; tone: BadgeTone }
> = {
  activity: { label: "Recorded activity, not an outcome", tone: "ink" },
  pending: { label: "Pending: ministry to confirm", tone: "clay" },
  simulated: { label: "Demonstration only", tone: "risk" },
  verified: { label: "Verified from source", tone: "sage" },
};

export function FactStateBadge({ state }: { state: DemonstrationFactState }) {
  const { label, tone } = FACT_STATE[state];
  return <Badge tone={tone}>{label}</Badge>;
}

/** The information gathered about the ministry, each fact with its standing. */
export function GatheredFacts({ facts }: { facts: Demonstration["facts"] }) {
  if (facts.length === 0) {
    return null;
  }

  return (
    <ul className="divide-y divide-[#E4DCCB]">
      {facts.map((fact) => (
        <li
          className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
          key={`${fact.label}-${fact.value}`}
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#1A4480]">{fact.label}</p>
            <p className="text-sm text-[#344054]">{fact.value}</p>
            {fact.source ? (
              <p className="mt-0.5 text-xs text-[#7088A5]">Source: {fact.source}</p>
            ) : null}
          </div>
          <div className="shrink-0">
            <FactStateBadge state={fact.state} />
          </div>
        </li>
      ))}
    </ul>
  );
}

const PROGRESS_STATE: Record<
  Demonstration["progress"][number]["state"],
  { label: string; tone: BadgeTone }
> = {
  current: { label: "In progress", tone: "ink" },
  done: { label: "Done", tone: "sage" },
  needs_founder: { label: "Needs the ministry's confirmation", tone: "clay" },
  needs_independent: { label: "Needs an independent reviewer", tone: "brass" },
  pending: { label: "Not started", tone: "neutral" },
  simulated: { label: "Demonstration only", tone: "risk" },
};

export function ProgressList({
  progress,
}: {
  progress: Demonstration["progress"];
}) {
  return (
    <ol className="space-y-3">
      {progress.map((item, index) => {
        const state = PROGRESS_STATE[item.state];
        return (
          <li
            className="flex gap-3 rounded-2xl border border-[#E4DCCB] bg-white/70 p-3"
            key={item.step}
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#EBE4D5] text-xs font-bold text-[#1A4480]">
              {index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-[#1A4480]">{item.step}</p>
                <Badge tone={state.tone}>{state.label}</Badge>
              </div>
              {item.note ? (
                <p className="mt-1 text-sm text-[#4F6357]">{item.note}</p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

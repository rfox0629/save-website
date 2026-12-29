import { Badge } from "@/components/save/primitives";
import {
  ASSESSMENT_STAGES,
  ONGOING_ACCOUNTABILITY,
  type AssessmentStagePosition,
} from "@/lib/assessment-stages";

/** The five stages with where this assessment stands (decision M-9). */
export function StageStrip({ stage }: { stage: AssessmentStagePosition }) {
  return (
    <ol
      aria-label="Assessment stages"
      className="flex flex-wrap gap-x-5 gap-y-2 text-caption"
    >
      {ASSESSMENT_STAGES.map((item) => {
        const current = stage.current === item.id;
        const done = stage.completed.includes(item.id);

        return (
          <li
            aria-current={current ? "step" : undefined}
            className={current ? "font-semibold text-ink-900" : "text-ink-500"}
            key={item.id}
          >
            {item.number}. {item.name}{" "}
            {current ? (
              <Badge tone={stage.stopped ? "neutral" : "ink"}>
                {stage.stopped ? "Not advanced" : "Current"}
              </Badge>
            ) : done ? (
              <Badge tone="sage">Done</Badge>
            ) : null}
          </li>
        );
      })}
      {stage.ongoing ? (
        <li aria-current="step" className="font-semibold text-ink-900">
          {ONGOING_ACCOUNTABILITY.name} <Badge tone="ink">Current</Badge>
        </li>
      ) : null}
    </ol>
  );
}

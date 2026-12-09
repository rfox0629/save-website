"use client";

import Link from "next/link";
import { useState } from "react";

import {
  Badge,
  Btn,
  Callout,
  Card,
  CardBody,
  CardHeader,
} from "@/components/save/primitives";

type Step = {
  action: string;
  /** The button as it reads in real use. */
  reviewAction: string;
  done: string;
  note: string;
  title: string;
};

const STEPS: Step[] = [
  {
    action: "Simulate author submission",
    reviewAction: "Submit for review",
    done: "Draft submitted for review",
    note: "The author, who has no tie to the ministry, finishes the draft and submits it.",
    title: "SAVE Brief drafted",
  },
  {
    action: "Simulate second-reviewer approval",
    reviewAction: "Approve as second reviewer",
    done: "Approved by a second reviewer",
    note: "A different reviewer, also independent of the ministry, approves it. SAVE refuses an author's approval of their own Brief.",
    title: "Independent second-reviewer approval",
  },
  {
    action: "Simulate formal decision",
    reviewAction: "Record decision",
    done: "Decision recorded",
    note: "An administrator records SAVE's formal decision on the application.",
    title: "Formal SAVE decision",
  },
  {
    action: "Simulate publication",
    reviewAction: "Publish to donors",
    done: "Published to donors",
    note: "Publication needs the approval, the recorded decision, and the founder's authorization.",
    title: "Publication to donors",
  },
];

/**
 * The approval workflow, simulated in the browser for the public preview.
 * Every step runs only in this page's memory: nothing is sent anywhere, and a
 * reload starts again.
 */
export function SimulatedApproval({
  decision,
  donorBriefHref,
  realStatus,
  review = false,
}: {
  decision: { notes: string; outcome: string } | null;
  donorBriefHref: string;
  realStatus: string;
  /** The private review view: the steps without simulation wording. */
  review?: boolean;
}) {
  const [completed, setCompleted] = useState(0);

  return (
    <div className="space-y-6">
      {review ? null : (
        <Callout title="A simulation: nothing here is recorded" tone="risk">
          Each button below shows what the next step looks like. It changes
          nothing in SAVE, and reloading the page starts again. Real status:{" "}
          {realStatus}.
        </Callout>
      )}

      <Card>
        <CardHeader
          action={
            completed > 0 ? (
              <Btn onClick={() => setCompleted(0)} size="sm" variant="ghost">
                Start again
              </Btn>
            ) : null
          }
          description="From a drafted Brief to donors, and who must act at each step."
          title="Approval workflow"
        />
        <CardBody>
          <ol className="space-y-3">
            {STEPS.map((step, index) => {
              const isDone = index < completed;
              const isNext = index === completed;
              return (
                <li
                  className="flex flex-col gap-3 rounded-md border border-hairline p-4 sm:flex-row sm:items-start sm:justify-between"
                  data-testid={`approval-step-${index + 1}`}
                  key={step.title}
                >
                  <div className="min-w-0">
                    <p className="font-medium text-ink-900">
                      {index + 1}. {step.title}
                    </p>
                    <p className="mt-1 text-sm text-ink-600">{step.note}</p>
                    {isDone && index === 2 && decision ? (
                      <p className="mt-2 text-sm text-ink-800">
                        <span className="font-semibold">
                          {review ? "Decision:" : "Decision (simulated):"}
                        </span>{" "}
                        {decision.outcome}. {decision.notes}
                      </p>
                    ) : null}
                    {isDone && index === 3 ? (
                      <Link
                        className="mt-2 inline-block text-sm font-semibold text-ink-900 underline underline-offset-4"
                        href={donorBriefHref}
                      >
                        See the Brief as a donor sees it
                      </Link>
                    ) : null}
                  </div>
                  <div className="shrink-0">
                    {isDone ? (
                      <Badge tone="sage">
                        {review ? step.done : `${step.done} (simulated)`}
                      </Badge>
                    ) : isNext ? (
                      <Btn onClick={() => setCompleted(index + 1)} size="sm">
                        {review ? step.reviewAction : step.action}
                      </Btn>
                    ) : (
                      <Badge tone="neutral">Waiting</Badge>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </CardBody>
      </Card>
    </div>
  );
}

"use client";

import { useState } from "react";

import {
  ErrorText,
  postJson,
  useAction,
} from "@/components/dashboard/workspace-actions";
import { Badge, Btn, CardBody, formatDate } from "@/components/save/primitives";
import type { BoardOversightAnswer } from "@/lib/voice-alignment";

/**
 * Board members' own answers, fetched only when a reviewer asks for them.
 * Each opening is recorded in the assessment's history.
 */
export function BoardAnswers({ applicationId }: { applicationId: string }) {
  const { error, pending, run } = useAction();
  const [answers, setAnswers] = useState<BoardOversightAnswer[] | null>(null);

  if (!answers) {
    return (
      <CardBody className="border-t border-hairline">
        <p className="max-w-prose text-caption leading-relaxed text-ink-500">
          Individual answers are confidential to SAVE. Opening them is recorded
          in this assessment&rsquo;s history.
        </p>
        <Btn
          className="mt-3"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const result = await postJson<{
                answers: BoardOversightAnswer[];
              }>(
                `/api/applications/${applicationId}/voice-alignment/board-answers`,
              );
              setAnswers(result.answers);
            }, "The answers could not be opened.")
          }
          size="sm"
          variant="secondary"
        >
          {pending ? "Opening…" : "Show individual answers"}
        </Btn>
        <ErrorText>{error}</ErrorText>
      </CardBody>
    );
  }

  const average =
    answers.reduce((total, answer) => total + answer.rating, 0) /
    Math.max(answers.length, 1);

  return (
    <div className="border-t border-hairline">
      <p className="px-6 pt-4 text-sm text-ink-600">
        Average of {answers.length}: {average.toFixed(1)} of 5
      </p>
      <ul className="divide-y divide-hairline">
        {answers.map((answer) => (
          <li className="px-6 py-4" key={answer.id}>
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge tone="neutral">{answer.rating} of 5</Badge>
              <span className="text-sm font-semibold text-ink-900">
                {answer.name}
              </span>
              <span className="text-caption text-ink-400">
                {answer.role ? `${answer.role} · ` : ""}
                {formatDate(answer.submittedAt)}
              </span>
            </div>
            <p className="mt-2 max-w-prose whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700">
              {answer.explanation}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

import { DiligenceAnswerForm } from "@/components/dashboard/diligence-actions";
import { Badge, formatDate } from "@/components/save/primitives";
import { getRelocatedDiligence } from "@/lib/relocated-diligence";
import type { ReviewerNote } from "@/lib/supabase/types";

/**
 * The four questions that left the Complete Application (M-8), for a reviewer
 * to answer from a document or in time with leadership.
 */
export function RelocatedQuestions({
  applicationId,
  documents,
  notes,
}: {
  applicationId: string;
  documents: { document_type: string }[];
  notes: ReviewerNote[];
}) {
  return (
    <div className="border-t border-hairline px-6 py-5">
      <h3 className="text-sm font-semibold text-ink-900">
        Questions for this conversation
      </h3>
      <p className="mt-1 max-w-prose text-caption leading-relaxed text-ink-500">
        The application no longer asks these, so a reviewer finds out and
        records each answer here, as a note for SAVE staff. The ministry does
        not see it, and it is not scored.
      </p>
      <ul className="mt-4 space-y-5">
        {getRelocatedDiligence(notes, documents).map(
          ({ answer, documentReceived, question, section }) => (
            <li key={question.key}>
              <div className="flex flex-wrap items-center gap-2.5">
                <p className="text-sm font-medium text-ink-900">
                  {question.question}
                </p>
                <Badge tone={answer ? "sage" : "neutral"}>
                  {answer ? "Recorded" : "Not yet recorded"}
                </Badge>
                {documentReceived ? (
                  <Badge tone="ink">Document received</Badge>
                ) : null}
              </div>
              {answer ? (
                <>
                  <p className="mt-1.5 max-w-prose whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700">
                    {answer.note}
                  </p>
                  <p className="mt-1 text-caption text-ink-400">
                    {answer.reviewer_actor_name ?? "SAVE reviewer"} ·{" "}
                    {formatDate(answer.created_at)}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-caption text-ink-500">{question.how}</p>
              )}
              <DiligenceAnswerForm
                applicationId={applicationId}
                question={question.question}
                recorded={answer !== null}
                section={section}
              />
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

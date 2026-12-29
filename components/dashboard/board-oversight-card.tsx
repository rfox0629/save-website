import {
  Badge,
  Callout,
  Card,
  CardBody,
  CardHeader,
  DataList,
  DataRow,
  formatDate,
} from "@/components/save/primitives";
import { EvidenceTag } from "@/components/save/evidence";
import type { BoardOversight } from "@/lib/voice-alignment";

/**
 * The leadership's view of the board beside the board members' own (M-6).
 * Rendered on the server: a reader who may not see the individual answers
 * receives only how many there are.
 */
export function BoardOversightCard({
  leadershipRating,
  oversight,
}: {
  leadershipRating: number | null;
  oversight: BoardOversight;
}) {
  const { answerCount, answers } = oversight;
  const average = answers?.length
    ? answers.reduce((total, answer) => total + answer.rating, 0) /
      answers.length
    : null;

  return (
    <Card>
      <CardHeader
        description="Leadership rates how willing the board is to challenge it. Board members say, separately and in confidence, whether they feel able to. Compare the two and discuss any meaningful difference. It changes no score, and a difference is not by itself a finding."
        title="Board oversight: leadership and board members"
      >
        <EvidenceTag kind="voice_alignment" />
      </CardHeader>
      <CardBody>
        <DataList>
          <DataRow
            label="Leadership's rating (self-reported)"
            value={
              leadershipRating === null
                ? "Not answered yet"
                : `${leadershipRating} of 5`
            }
          />
          <DataRow
            label="Board members who answered"
            value={
              average === null
                ? answerCount
                : `${answerCount}, average ${average.toFixed(1)} of 5`
            }
          />
        </DataList>
        {answers === null && answerCount > 0 ? (
          <div className="mt-4">
            <Callout title="Individual answers are protected" tone="ink">
              They are shown only to staff who have declared no conflict of
              interest on this assessment. You declare when you approve the
              inquiry, write the Brief or review it.
            </Callout>
          </div>
        ) : null}
      </CardBody>
      {answers?.length ? (
        <ul className="divide-y divide-hairline border-t border-hairline">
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
      ) : null}
    </Card>
  );
}

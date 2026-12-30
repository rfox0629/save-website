import { BoardAnswers } from "@/components/dashboard/board-answers";
import { EvidenceTag } from "@/components/save/evidence";
import {
  Callout,
  Card,
  CardBody,
  CardHeader,
  DataList,
  DataRow,
} from "@/components/save/primitives";
import type { BoardOversight } from "@/lib/voice-alignment";

/**
 * The leadership's view of the board beside the board members' own (M-6).
 * The page holds only how many answered. A reader who may see the answers
 * opens them, and that is recorded.
 */
export function BoardOversightCard({
  applicationId,
  leadershipRating,
  oversight,
}: {
  applicationId: string;
  leadershipRating: number | null;
  oversight: BoardOversight;
}) {
  const { answerCount, mayReadAnswers } = oversight;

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
          <DataRow label="Board members who answered" value={answerCount} />
        </DataList>
        {!mayReadAnswers && answerCount > 0 ? (
          <div className="mt-4">
            <Callout title="Individual answers are protected" tone="ink">
              They are shown only to staff who have declared no conflict of
              interest on this assessment. You declare when you approve the
              inquiry, write the Brief or review it.
            </Callout>
          </div>
        ) : null}
      </CardBody>
      {mayReadAnswers && answerCount > 0 ? (
        <BoardAnswers applicationId={applicationId} />
      ) : null}
    </Card>
  );
}

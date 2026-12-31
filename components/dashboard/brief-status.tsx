import { Badge } from "@/components/save/primitives";
import { formatDay, type AssessmentValidity } from "@/lib/validity";

/** What donors can see of a Brief right now, for staff (M-5, M-12). */
export function BriefStatusBadge({
  published,
  validity,
}: {
  published: boolean;
  validity: AssessmentValidity | null;
}) {
  if (!published) {
    return <Badge tone="neutral">Not published</Badge>;
  }
  if (validity?.status === "current") {
    return <Badge tone="sage">Published to donors</Badge>;
  }
  if (validity?.status === "review_due") {
    return <Badge tone="clay">Published to donors, review due</Badge>;
  }

  return <Badge tone="risk">Out of date, hidden from donors</Badge>;
}

export function ValidityDates({ validity }: { validity: AssessmentValidity }) {
  const { assessedOn, nextReviewOn, status, withdrawnOn } = validity;

  return (
    <p className="text-caption leading-relaxed text-ink-600">
      Assessed {formatDay(assessedOn)}. Next review {formatDay(nextReviewOn)}.{" "}
      {status === "expired"
        ? `Out of date since ${formatDay(withdrawnOn)}: donors no longer see this assessment.`
        : `Donors stop seeing it on ${formatDay(withdrawnOn)} unless SAVE has reassessed the ministry.`}
    </p>
  );
}

import { SignOutButton } from "@/components/auth/sign-out-button";
import { ConflictWithdrawalControls } from "@/components/dashboard/conflict-actions";
import { StaffShell } from "@/components/dashboard/staff-shell";
import { AssignReviewerForm } from "@/components/dashboard/workspace-actions";
import {
  Badge,
  Callout,
  Card,
  CardBody,
  CardHeader,
  PageTitle,
} from "@/components/save/primitives";
import { TopBar } from "@/components/save/shell";
import { DECLARED_CONFLICT_MESSAGE } from "@/lib/declaration-shared";
import { getConflictPageData, getStatusLabel } from "@/lib/review";

/**
 * What staff who declared a conflict of interest see in place of a ministry's
 * assessment. It loads none of it: only who has the assessment now, and what
 * they can still do, which is to hand it over or take a Brief down.
 */
export default async function ConflictPage({
  params,
}: {
  params: { id: string };
}) {
  const data = await getConflictPageData(params.id);

  return (
    <StaffShell
      active="queue"
      topBar={
        <TopBar
          actions={
            <SignOutButton className="save-focus-ring rounded-md border border-hairline px-3 py-1.5 text-caption font-semibold text-ink-500 transition hover:bg-paper-200 hover:text-ink-800" />
          }
          breadcrumb={[
            { href: "/dashboard", label: "Queue" },
            { label: data.organizationName },
          ]}
          status={<Badge tone="neutral">{getStatusLabel(data.status)}</Badge>}
        />
      }
    >
      <PageTitle eyebrow="Conflict of interest">
        {data.organizationName}
      </PageTitle>
      <div className="mt-7 max-w-2xl space-y-6">
        <Callout title="This assessment is closed to you" tone="clay">
          {DECLARED_CONFLICT_MESSAGE} Its application, documents, notes, scores,
          Voice Alignment and Brief drafts are open only to colleagues without a
          conflict. If you also represent this ministry, use its own portal
          account to read and answer its application.
        </Callout>
        <Card>
          <CardHeader
            description="You can hand the assessment to a colleague. You see nothing of their work on it."
            title="Assignment"
          />
          <CardBody>
            <p className="text-sm font-semibold text-ink-900">
              {data.assignedReviewer ?? "Unassigned"}
            </p>
            <div className="mt-4">
              <AssignReviewerForm
                applicationId={data.applicationId}
                current={data.assignedReviewer}
                reviewers={data.reviewers}
              />
            </div>
            <ConflictWithdrawalControls
              applicationId={data.applicationId}
              isApproved={data.isApproved}
              isPublished={data.isPublished}
            />
          </CardBody>
        </Card>
      </div>
    </StaffShell>
  );
}

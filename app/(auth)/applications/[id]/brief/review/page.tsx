import { ViewModeSwitcher } from "@/components/app/view-mode-switcher";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { SaveBrief } from "@/components/brief/save-brief";
import { BriefReviewControls } from "@/components/dashboard/publishing-actions";
import { StaffShell } from "@/components/dashboard/staff-shell";
import {
  Badge,
  Btn,
  Callout,
  Card,
  CardBody,
  CardHeader,
  PageTitle,
  formatDate,
} from "@/components/save/primitives";
import { TopBar } from "@/components/save/shell";
import { getBriefEditorData } from "@/lib/brief";
import {
  formatWithdrawalMessage,
  type BriefApprovalBasis,
  type ScoreOverride,
} from "@/lib/brief-review";
import { hasPotentialConcern } from "@/lib/donor-brief-view";
import { needsJustification } from "@/lib/recommendation-thresholds";
import { getStatusLabel } from "@/lib/review";
import { toBriefValidity } from "@/lib/validity";
import { getViewerContext } from "@/lib/view-mode";

type BriefReviewPageProps = {
  params: {
    id: string;
  };
};

const EVENT_LABEL: Record<string, string> = {
  approved: "Approved",
  changes_requested: "Sent back",
  published: "Published",
  saved: "Version saved",
  unpublished: "Unpublished",
  withdrawn: "Approval withdrawn",
};

/**
 * What the approval rests on besides the Brief: the score and any reviewer's
 * change to it, time with leadership, the confirmed Voice Alignment status and
 * the documents on file. Staff only. It is stored with the approval, and
 * nothing is approved if it has changed since.
 */
function ApprovalBasis({
  basis,
  level,
  overrides,
  unreviewedDocuments,
}: {
  basis: BriefApprovalBasis;
  level: string | null;
  overrides: ScoreOverride[];
  unreviewedDocuments: number;
}) {
  const facts = [
    { label: "Level in the Brief", value: level ?? "Not chosen yet" },
    {
      label: "Score",
      value: basis.score === null ? "Not scored" : `${basis.score} of 100`,
    },
    {
      label: "Score indicates",
      value: basis.hard_stop
        ? "Hard stop: Not Recommended"
        : (basis.indicated_level ?? "Nothing: there is no valid score"),
    },
    {
      label: "In-person time",
      value:
        basis.in_person_engagements > 0
          ? `${basis.in_person_engagements} completed`
          : basis.in_person_exception
            ? `None. Exception: ${basis.in_person_exception}`
            : "None",
    },
    {
      label: "Voice Alignment",
      value: !basis.voice_alignment_status
        ? "Not confirmed by a reviewer"
        : `${getStatusLabel(basis.voice_alignment_status)}${
            basis.voice_alignment_current
              ? ", confirmed by a reviewer"
              : ", confirmed for an earlier synthesis"
          }`,
    },
    {
      label: "Documents on file",
      value:
        basis.documents.length === 0
          ? "None"
          : `${basis.documents.length}, ${
              unreviewedDocuments === 0
                ? "all reviewed"
                : `${unreviewedDocuments} not yet reviewed`
            }`,
    },
  ];

  return (
    <div
      className="rounded-lg border border-slate-300 bg-white p-4"
      data-approval-basis=""
    >
      <p className="font-semibold text-ink-900">Score and recommendation</p>
      <dl className="mt-2 space-y-1.5 text-caption leading-relaxed">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt className="inline text-ink-500">{fact.label}: </dt>
            <dd className="inline font-medium text-ink-800">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {overrides.length > 0 ? (
        <div
          className="mt-3 space-y-2 border-t border-hairline pt-3 text-caption leading-relaxed"
          data-score-overrides=""
        >
          <p className="font-semibold text-clay-700">
            {overrides.length === 1
              ? "A reviewer changed this score"
              : "Reviewers changed this score"}
          </p>
          {overrides.map((override) => (
            <p className="text-ink-800" key={override.id}>
              {override.by} changed the {override.category} score from{" "}
              {override.from ?? "none"} to {override.to ?? "none"} on{" "}
              {formatDate(override.at)}: &ldquo;{override.reason}&rdquo;
            </p>
          ))}
        </div>
      ) : null}
      {level && needsJustification(level, basis) ? (
        <p className="mt-3 border-t border-hairline pt-3 text-caption font-semibold leading-relaxed text-clay-700">
          The level differs from what the score indicates. The author&rsquo;s
          reasons are the Brief&rsquo;s Recommendation rationale: approve only
          if the evidence supports them.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The second reviewer's screen (decisions F-4, F-5, F-7). Inside the white
 * panel is exactly what donors will read; everything in the grey frame around
 * it is for staff only. Below it, the Brief's permanent history.
 */
export default async function BriefReviewPage({
  params,
}: BriefReviewPageProps) {
  const [data, viewer] = await Promise.all([
    getBriefEditorData(params.id),
    getViewerContext(),
  ]);
  const live = data.live;
  const approved = Boolean(data.brief?.approved_by);
  const approvedIsCurrent =
    approved && live !== null && data.approvedHash === live.hash;
  const latestEvent = data.history?.entries.find(
    (entry) => entry.event !== "saved",
  );
  const currentVersion = live
    ? data.history?.versions.find((version) => version.hash === live.hash)
    : undefined;

  return (
    <StaffShell
      active="queue"
      topBar={
        <TopBar
          actions={
            <>
              <ViewModeSwitcher
                canPreview={viewer.canPreview}
                currentViewMode={viewer.currentViewMode}
              />
              <SignOutButton className="save-focus-ring rounded-md border border-hairline px-3 py-1.5 text-caption font-semibold text-ink-500 transition hover:bg-paper-200 hover:text-ink-800" />
            </>
          }
          breadcrumb={[
            { href: "/dashboard", label: "Queue" },
            {
              href: `/applications/${params.id}`,
              label: data.organizationName,
            },
            { href: `/applications/${params.id}/brief`, label: "Donor brief" },
            { label: "Review" },
          ]}
          status={
            approved ? (
              <Badge tone="sage">Approved</Badge>
            ) : (
              <Badge tone="clay">Awaiting second reviewer</Badge>
            )
          }
        />
      }
    >
      <PageTitle
        description="Approve the Brief exactly as donors will read it."
        eyebrow={`Application ${params.id.slice(0, 8)}`}
      >
        Approve Brief
      </PageTitle>

      {latestEvent?.event === "withdrawn" && !approved ? (
        <div className="mt-6">
          <Callout title="Approval withdrawn" tone="clay">
            {formatWithdrawalMessage(
              latestEvent.at,
              latestEvent.reason ?? "the Brief changed",
            )}
          </Callout>
        </div>
      ) : null}

      {!data.brief || !live ? (
        <div className="mt-6">
          <Callout title="No Brief to review yet" tone="ink">
            The author writes the Brief first.{" "}
            <Btn
              href={`/applications/${params.id}/brief`}
              size="sm"
              variant="ghost"
            >
              Open the Brief editor
            </Btn>
          </Callout>
        </div>
      ) : (
        <section
          className="mt-6 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-100 p-4 md:p-6"
          data-staff-frame=""
        >
          <p className="rounded-lg border border-[#1A4480] bg-[#EAF0F8] px-4 py-3 text-sm font-semibold text-[#0E2E5C]">
            You are approving exactly what donors will see. Anything in the grey
            area is for staff only.
          </p>
          {approved && !approvedIsCurrent ? (
            <p className="mt-3 text-sm font-semibold text-risk-700">
              The Brief as it stands no longer matches the approved version.
              Donors read only the approved version; withdraw it and approve
              again to publish this one.
            </p>
          ) : null}
          <div className="mt-4 grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0">
              <SaveBrief
                document={live.document}
                validity={toBriefValidity(data.validity)}
              />
            </div>
            <aside className="space-y-4 text-sm">
              <div className="rounded-lg border border-slate-300 bg-white p-4">
                <p className="font-semibold text-ink-900">
                  Version {currentVersion?.version ?? "not yet saved"}
                </p>
                <p className="mt-1 break-all font-mono text-[11px] text-ink-500">
                  {live.hash.slice(0, 16)}
                </p>
              </div>
              <ApprovalBasis
                basis={data.basis}
                level={live.document.recommendation.level}
                overrides={data.overrides}
                unreviewedDocuments={data.unreviewedDocuments}
              />
              <div className="rounded-lg border border-slate-300 bg-white p-4">
                <p className="font-semibold text-ink-900">
                  Confidential (staff only)
                </p>
                <p className="mt-1 text-caption leading-relaxed text-ink-500">
                  Reviewer notes, Voice Alignment responses, the AI summary,
                  risk flags and documents are in the application workspace.
                  None of it is shown to donors.
                </p>
                <Btn
                  className="mt-2"
                  href={`/applications/${params.id}`}
                  size="sm"
                  variant="ghost"
                >
                  Open the workspace
                </Btn>
              </div>
              <div className="rounded-lg border border-slate-300 bg-white p-4">
                <BriefReviewControls
                  applicationId={params.id}
                  approved={approvedIsCurrent}
                  basis={data.basis}
                  contentHash={live.hash}
                  hasCautions={live.document.cautions.length > 0}
                  hasConcern={hasPotentialConcern(
                    live.document.externalChecks.rows,
                  )}
                  isAuthor={data.isAuthor}
                  overrodeScore={data.overrodeScore}
                />
              </div>
            </aside>
          </div>
        </section>
      )}

      {data.history ? (
        <div className="mt-8">
          <Card>
            <CardHeader
              description="Kept permanently. Approved versions are read-only records of exactly what donors saw."
              title="History"
            />
            <CardBody className="overflow-x-auto">
              <table className="w-full text-left text-sm" data-brief-history="">
                <thead>
                  <tr className="border-b border-hairline text-caption text-ink-500">
                    <th className="py-2 pr-4">Version</th>
                    <th className="py-2 pr-4">Event</th>
                    <th className="py-2 pr-4">By</th>
                    <th className="py-2 pr-4">When</th>
                    <th className="py-2">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history.entries.map((entry, index) => (
                    <tr
                      className="border-b border-hairline align-top last:border-0"
                      data-history-event={entry.event}
                      key={`${entry.at}-${index}`}
                    >
                      <td className="py-2 pr-4">{entry.version ?? "—"}</td>
                      <td className="py-2 pr-4">{EVENT_LABEL[entry.event]}</td>
                      <td className="py-2 pr-4">{entry.by}</td>
                      <td className="py-2 pr-4">{formatDate(entry.at)}</td>
                      <td className="py-2">{entry.reason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {data.history.versions.length > 0 ? (
                <div className="mt-6 space-y-3">
                  {data.history.versions.map((version) => (
                    <details
                      className="rounded-lg border border-hairline"
                      data-brief-version={version.version}
                      key={version.id}
                    >
                      <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink-900">
                        Version {version.version}
                        {version.id === data.brief?.approved_version_id
                          ? " (approved: what donors read)"
                          : ""}{" "}
                        · {formatDate(version.createdAt)}
                      </summary>
                      <div className="border-t border-hairline p-4">
                        {version.document ? (
                          <SaveBrief document={version.document} />
                        ) : (
                          <p className="text-caption text-ink-500">
                            This version cannot be displayed.
                          </p>
                        )}
                      </div>
                    </details>
                  ))}
                </div>
              ) : null}
            </CardBody>
          </Card>
        </div>
      ) : null}
    </StaffShell>
  );
}

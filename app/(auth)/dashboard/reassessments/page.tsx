import Link from "next/link";

import { SignOutButton } from "@/components/auth/sign-out-button";
import { StaffShell } from "@/components/dashboard/staff-shell";
import {
  Badge,
  Card,
  CardBody,
  PageTitle,
  Table,
  Td,
  Th,
  formatDate,
  type BadgeTone,
} from "@/components/save/primitives";
import { TopBar } from "@/components/save/shell";
import {
  getReassessments,
  type Reassessment,
  type ReassessmentState,
} from "@/lib/reassessments";
import { formatDay } from "@/lib/validity";

const STATE: Record<ReassessmentState, { label: string; tone: BadgeTone }> = {
  current: { label: "Current", tone: "sage" },
  due: { label: "Review due", tone: "clay" },
  overdue: { label: "Overdue", tone: "risk" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
};

function explain({ state, validity, withdrawal }: Reassessment) {
  if (withdrawal) {
    return `Donors have not seen it since ${formatDate(withdrawal.at)}${withdrawal.reason ? `: ${withdrawal.reason}` : ""}.`;
  }
  if (!validity) {
    return "Donors do not see it.";
  }
  if (state === "overdue") {
    return `Donors have not seen it since ${formatDay(validity.withdrawnOn)}.`;
  }

  return `Donors stop seeing it on ${formatDay(validity.withdrawnOn)} unless SAVE reassesses it.`;
}

export default async function ReassessmentsPage() {
  const rows = await getReassessments();

  return (
    <StaffShell
      active="reassessments"
      topBar={
        <TopBar
          actions={
            <SignOutButton className="save-focus-ring rounded-md border border-hairline px-3 py-1.5 text-caption font-semibold text-ink-500 transition hover:bg-paper-200 hover:text-ink-800" />
          }
          breadcrumb={[{ label: "Reassessments" }]}
        />
      }
    >
      <PageTitle
        description="An assessment stands for twelve months from SAVE's decision. For the next ninety days it is due for review, and then donors stop seeing it. To reassess a ministry, open its application and reopen evidence collection."
        eyebrow="Operations"
      >
        Reassessments
      </PageTitle>

      <Card className="mt-8">
        {rows.length === 0 ? (
          <CardBody>
            <p className="text-sm text-ink-600">
              SAVE has not published an assessment yet. Each one is listed here
              once it has been published.
            </p>
          </CardBody>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Ministry</Th>
                <Th>Status</Th>
                <Th>Assessed</Th>
                <Th>Next review</Th>
                <Th>For donors</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr data-reassessment={row.state} key={row.applicationId}>
                  <Td>
                    <Link
                      className="save-focus-ring font-semibold text-ink-900 underline-offset-4 hover:underline"
                      href={`/applications/${row.applicationId}`}
                    >
                      {row.organizationName}
                    </Link>
                  </Td>
                  <Td>
                    <Badge tone={STATE[row.state].tone}>
                      {STATE[row.state].label}
                    </Badge>
                  </Td>
                  <Td>
                    {row.validity
                      ? formatDay(row.validity.assessedOn)
                      : "Under reassessment"}
                  </Td>
                  <Td>
                    {row.validity ? formatDay(row.validity.nextReviewOn) : "—"}
                  </Td>
                  <Td>{explain(row)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </StaffShell>
  );
}

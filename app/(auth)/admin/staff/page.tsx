import type { Metadata } from "next";

import { HistoryTable } from "@/components/dashboard/history-table";
import {
  InviteStaffForm,
  StaffAccountActions,
} from "@/components/dashboard/staff-accounts";
import { StaffShell } from "@/components/dashboard/staff-shell";
import {
  Badge,
  Callout,
  Card,
  CardBody,
  CardHeader,
  PageTitle,
  formatDate,
} from "@/components/save/primitives";
import { getStaffAccounts, type StaffAccount } from "@/lib/staff-accounts";
import { isTwoStepRequired } from "@/lib/staff-session";

export const metadata: Metadata = { title: "Staff" };

function StatusBadge({ account }: { account: StaffAccount }) {
  if (account.deactivatedAt) {
    return <Badge tone="risk">Deactivated</Badge>;
  }

  if (!account.hasSignedIn) {
    return <Badge tone="brass">Invited</Badge>;
  }

  return account.rulesAcceptedAt &&
    (account.authenticators > 0 || !isTwoStepRequired()) ? (
    <Badge tone="sage">Active</Badge>
  ) : (
    <Badge tone="brass">Setting up</Badge>
  );
}

function describeSignIn(account: StaffAccount) {
  return [
    account.lastSignInAt
      ? `Last signed in ${formatDate(account.lastSignInAt)}`
      : "Has not signed in yet",
    account.authenticators === 1
      ? "1 authenticator (needs a second)"
      : `${account.authenticators} authenticators`,
    account.rulesAcceptedAt
      ? `Accepted the confidentiality rules ${formatDate(account.rulesAcceptedAt)}`
      : "Has not accepted the confidentiality rules",
  ].join(" · ");
}

export default async function StaffPage() {
  const { accounts, history } = await getStaffAccounts();

  return (
    <StaffShell active="staff">
      <PageTitle description="Everyone who can see ministry evidence. Each change to an account is kept in the history below.">
        Staff
      </PageTitle>

      {isTwoStepRequired() ? null : (
        <Callout
          className="mt-7"
          title="Two-step sign-in is optional right now"
          tone="brass"
        >
          <p>
            Make it mandatory before you invite anyone: set
            STAFF_TWO_STEP_SIGN_IN to &quot;required&quot; in the site&apos;s
            settings and deploy again.
          </p>
        </Callout>
      )}

      <Card className="mt-7">
        <CardHeader
          description={`They get an email with a link to choose a password. They see nothing until they have ${isTwoStepRequired() ? "set up two-step sign-in and " : ""}accepted the confidentiality rules.`}
          title="Invite someone"
        />
        <CardBody>
          <InviteStaffForm />
        </CardBody>
      </Card>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
        {accounts.map((account) => (
          <Card key={account.id}>
            <div className="px-6 py-5" data-staff-account={account.email}>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-lg font-semibold text-ink-900">
                  {account.name ?? account.email ?? "Unnamed account"}
                </h2>
                <Badge>
                  {account.role === "admin" ? "Administrator" : "Reviewer"}
                </Badge>
                <StatusBadge account={account} />
              </div>
              <p className="mt-1 break-all text-sm text-ink-600">
                {account.email ?? "No email on file"}
              </p>
              <p className="mt-2 text-caption leading-relaxed text-ink-500">
                {describeSignIn(account)}
              </p>
            </div>
            {account.isMe ? (
              <p className="border-t border-hairline px-6 py-4 text-caption text-ink-500">
                This is you. Another administrator has to change your account.
              </p>
            ) : (
              <StaffAccountActions account={account} />
            )}
          </Card>
        ))}
      </div>

      <Card className="mt-6">
        <CardHeader
          description="Invitations, role changes, closed accounts, authenticators and acknowledgements. Nobody can change or remove an entry."
          title="Account history"
        />
        <CardBody flush>
          <HistoryTable
            empty="Changes to staff accounts appear here."
            entries={history}
          />
        </CardBody>
      </Card>
    </StaffShell>
  );
}

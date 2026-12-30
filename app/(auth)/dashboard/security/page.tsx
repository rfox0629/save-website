import type { Metadata } from "next";

import { StaffShell } from "@/components/dashboard/staff-shell";
import {
  AuthenticatorSetupForm,
  RemoveAuthenticatorButton,
} from "@/components/dashboard/two-step";
import {
  Card,
  CardBody,
  CardHeader,
  PageTitle,
  formatDate,
} from "@/components/save/primitives";
import { requireReviewerPageAccess } from "@/lib/review";
import { getAuthenticators } from "@/lib/staff-session";

export const metadata: Metadata = { title: "Sign-in security" };

/** A staff member's own authenticators. */
export default async function SignInSecurityPage() {
  const { user } = await requireReviewerPageAccess();
  const authenticators = getAuthenticators(user);

  return (
    <StaffShell active="security">
      <PageTitle description="Two authenticators on two devices mean that losing one never locks you out.">
        Sign-in security
      </PageTitle>

      <div className="mt-7 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            description="A code from any of these signs you in."
            title="Your authenticators"
          />
          <CardBody flush>
            <ul className="divide-y divide-hairline" data-authenticators>
              {authenticators.map((factor) => (
                <li
                  className="flex items-center justify-between gap-4 px-6 py-4"
                  key={factor.id}
                >
                  <div>
                    <p className="text-sm font-semibold text-ink-900">
                      {factor.friendly_name ?? "Authenticator"}
                    </p>
                    <p className="text-caption text-ink-500">
                      Added {formatDate(factor.created_at)}
                    </p>
                  </div>
                  {authenticators.length > 1 ? (
                    <RemoveAuthenticatorButton
                      factorId={factor.id}
                      name={factor.friendly_name ?? "this authenticator"}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            description="On a second phone, a tablet, or a password manager on your computer."
            title="Add another"
          />
          <CardBody>
            <AuthenticatorSetupForm
              defaultName={authenticators.length > 1 ? "" : "Backup device"}
              // A finished set-up starts a new form.
              key={authenticators.length}
              next="/dashboard/security"
            />
          </CardBody>
        </Card>
      </div>
    </StaffShell>
  );
}

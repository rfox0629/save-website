import { NextResponse } from "next/server";

import { accessErrorStatus } from "@/lib/access-error";
import { AssessmentChangeError } from "@/lib/assessment-change";
import { declarationErrorStatus } from "@/lib/declaration-shared";
import { requireReviewerMutationAccess } from "@/lib/review";

type StaffContext = Awaited<ReturnType<typeof requireReviewerMutationAccess>>;

/**
 * Runs a staff API route. The caller is authenticated before anything else,
 * the body included, so a refused caller always gets 401 (no session) or 403
 * (not staff, deactivated, or not allowed this action), and never a
 * validation message about input it had no right to send. A refused or failed
 * assessment change answers with its own status. Anything else the action
 * rejects is answered with 400 and its message.
 *
 * The library functions behind these routes check access again themselves:
 * this is the route's answer, not the only check.
 */
export async function runStaffRoute(
  fallbackMessage: string,
  action: (context: StaffContext) => Promise<Response>,
): Promise<Response> {
  try {
    const context = await requireReviewerMutationAccess();
    return await action(context);
  } catch (error) {
    return staffErrorResponse(error, fallbackMessage);
  }
}

export function staffErrorResponse(error: unknown, fallbackMessage: string) {
  return NextResponse.json(
    { error: error instanceof Error ? error.message : fallbackMessage },
    {
      status:
        accessErrorStatus(error) ??
        declarationErrorStatus(error) ??
        (error instanceof AssessmentChangeError ? error.status : 400),
    },
  );
}

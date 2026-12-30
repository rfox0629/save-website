import { waitUntil } from "@vercel/functions";
import { headers } from "next/headers";
import { NextResponse } from "next/server";

import { toActorIdentity } from "@/lib/attribution";
import { assertNoDeclaredConflict } from "@/lib/declarations";
import { runFullVetting } from "@/lib/external/orchestrator";
import { isValidVettingRunToken } from "@/lib/internal-token";
import { requireReviewerMutationAccess } from "@/lib/review";
import { staffErrorResponse } from "@/lib/staff-route";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

/**
 * Starts SAVE's background evaluation (external checks, then scoring).
 *
 * Two callers are legitimate:
 * - SAVE's own server, immediately after a ministry submits its Complete
 *   Application, presenting a per-application HMAC token; and
 * - active staff (admin or reviewer) re-running checks from the workspace.
 *
 * A ministry session is deliberately not accepted. Re-running costs paid AI
 * calls, writes new score and check rows, and moves the application's status,
 * so a ministry could otherwise re-score itself at will.
 */
async function requireStaffRunner(applicationId: string) {
  const { profile, user } = await requireReviewerMutationAccess();
  await assertNoDeclaredConflict(createAdminClient(), applicationId, user.id);

  return toActorIdentity(user, profile);
}

/**
 * Nothing changes until the run has its results: they are recorded, and an
 * approval they make stale is withdrawn, in one transaction at the end.
 *
 * A submission is answered at once, and its run goes on by itself. Staff wait
 * for theirs, so that they see it finish or why it failed; it goes on too if
 * they leave the page.
 */
export async function POST(
  _request: Request,
  { params }: { params: { applicationId: string } },
) {
  const { applicationId } = params;

  try {
    const actor = isValidVettingRunToken(
      applicationId,
      headers().get("x-save-background-token"),
    )
      ? null
      : await requireStaffRunner(applicationId);

    const run = runFullVetting(applicationId, actor);

    waitUntil(
      run.catch((error) => {
        console.error(
          `The evaluation of application ${applicationId} failed, and nothing was recorded.`,
          error,
        );
      }),
    );

    if (actor) {
      await run;
    }

    return NextResponse.json({ applicationId, started: true });
  } catch (error) {
    return staffErrorResponse(
      error,
      "The evaluation failed, and nothing was recorded. Try again.",
    );
  }
}

import { waitUntil } from "@vercel/functions";
import { headers } from "next/headers";
import { NextResponse } from "next/server";

import { revokeBriefApprovalForMaterialChange } from "@/lib/brief-approval";
import { runFullVetting } from "@/lib/external/orchestrator";
import { isValidVettingRunToken } from "@/lib/internal-token";
import { requireReviewerMutationAccess } from "@/lib/review";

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
async function verifyAccess(applicationId: string) {
  const requestToken = headers().get("x-save-background-token");

  if (isValidVettingRunToken(applicationId, requestToken)) {
    return { status: 200 as const };
  }

  try {
    await requireReviewerMutationAccess();
    return { status: 200 as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unauthorized";
    return message === "Unauthorized"
      ? { error: "Authentication required.", status: 401 as const }
      : { error: "Only SAVE staff can run evaluation checks.", status: 403 as const };
  }
}

export async function POST(
  _request: Request,
  { params }: { params: { applicationId: string } },
) {
  const access = await verifyAccess(params.applicationId);

  if ("error" in access) {
    return NextResponse.json(
      { error: access.error },
      { status: access.status },
    );
  }

  // A run rewrites the external checks and the score, which a published
  // Brief shows donors (External Signals, the score). An approval given
  // before the run no longer describes what donors would read, so it is
  // revoked, and the Brief unpublished, before anything changes (review item
  // N23). With no approved Brief this changes nothing. If it cannot be
  // revoked, nothing runs.
  try {
    await revokeBriefApprovalForMaterialChange(
      params.applicationId,
      "the evaluation checks were run again",
    );
  } catch (error) {
    console.error("Could not revoke brief approval before the run", error);
    return NextResponse.json(
      { error: "Unable to start the evaluation run." },
      { status: 500 },
    );
  }

  waitUntil(
    runFullVetting(params.applicationId).catch((error) => {
      console.error("runFullVetting failed", error);
    }),
  );

  return NextResponse.json({
    applicationId: params.applicationId,
    started: true,
  });
}

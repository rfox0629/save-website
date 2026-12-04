import { waitUntil } from "@vercel/functions";
import { headers } from "next/headers";
import { NextResponse } from "next/server";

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
  const requestToken = (await headers()).get("x-save-background-token");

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
  props: { params: Promise<{ applicationId: string }> },
) {
  const params = await props.params;
  const access = await verifyAccess(params.applicationId);

  if ("error" in access) {
    return NextResponse.json(
      { error: access.error },
      { status: access.status },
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

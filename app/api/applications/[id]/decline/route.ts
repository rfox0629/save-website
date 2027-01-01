import { NextResponse } from "next/server";

import { changeDecline } from "@/lib/decline";
import { runStaffRoute } from "@/lib/staff-route";

/** Proposes declining the application, or answers a colleague's proposal. */
export async function POST(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to save this.", async () => {
    const body = await request.json().catch(() => null);

    await changeDecline({
      action: body?.action,
      applicationId: params.id,
      declaration: body?.declaration,
      note: body?.note,
      proposalId: body?.proposal_id,
      reasons: body?.reasons,
    });

    return NextResponse.json({ ok: true });
  });
}

import { NextResponse } from "next/server";

import { recordSaveDecision } from "@/lib/decision";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to record the decision.", async () => {
    const body = await request.json().catch(() => null);

    await recordSaveDecision({
      applicationId: params.id,
      approvedAt: body?.approved_at,
      declaration: body?.declaration,
      decision: body?.decision,
      notes: body?.notes,
    });

    return NextResponse.json({ ok: true });
  });
}

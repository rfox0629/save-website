import { NextResponse } from "next/server";

import { recordSaveDecision } from "@/lib/decision";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to record the decision.", async () => {
    const body = await request.json().catch(() => null);

    await recordSaveDecision({
      applicationId: params.id,
      decision: body?.decision,
      notes: body?.notes,
    });

    return NextResponse.json({ ok: true });
  });
}

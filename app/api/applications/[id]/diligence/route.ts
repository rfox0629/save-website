import { NextResponse } from "next/server";

import {
  saveDiligenceEngagement,
  setRelationalDiligenceException,
} from "@/lib/diligence";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to record the engagement.", async () => {
    const body = await request.json().catch(() => null);

    // The exception is a separate, admin-only action that happens to live on
    // the same resource; it is never part of recording an engagement.
    if (
      body?.action === "set_exception" ||
      body?.action === "clear_exception"
    ) {
      const reason = typeof body.reason === "string" ? body.reason : null;

      await setRelationalDiligenceException(params.id, {
        exception: body.action === "set_exception" ? reason : null,
        expected: typeof body.expected === "string" ? body.expected : null,
        reason,
      });

      return NextResponse.json({ ok: true });
    }

    await saveDiligenceEngagement(params.id, null, body ?? { kind: undefined });

    return NextResponse.json({ ok: true });
  });
}

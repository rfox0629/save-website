import { NextResponse } from "next/server";

import {
  createDiligenceEngagement,
  setRelationalDiligenceException,
} from "@/lib/diligence";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to record the engagement.", async () => {
    const body = await request.json().catch(() => null);

    // The exception is a separate, admin-only action that happens to live on
    // the same resource; it is never part of recording an engagement.
    if (body?.action === "set_exception") {
      await setRelationalDiligenceException(
        params.id,
        typeof body?.reason === "string" ? body.reason : null,
      );

      return NextResponse.json({ ok: true });
    }

    await createDiligenceEngagement(params.id, body ?? { kind: undefined });

    return NextResponse.json({ ok: true });
  });
}

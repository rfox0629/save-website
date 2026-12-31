import { NextResponse } from "next/server";

import { reportMaterialChange } from "@/lib/decision";
import { runStaffRoute } from "@/lib/staff-route";

/** Withdraws a Brief at once because something SAVE learned may change it (M-5). */
export async function POST(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to report the material change.", async () => {
    const body = await request.json().catch(() => null);

    await reportMaterialChange({
      applicationId: params.id,
      reason: body?.reason,
    });

    return NextResponse.json({ ok: true });
  });
}

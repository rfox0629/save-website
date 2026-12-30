import { NextResponse } from "next/server";

import { setEvidenceCollection } from "@/lib/decision";
import { runStaffRoute } from "@/lib/staff-route";

/** Reopens document uploads after a decision, or closes them again (M-11). */
export async function POST(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to change evidence collection.", async () => {
    const body = await request.json().catch(() => null);

    if (typeof body?.open !== "boolean") {
      return NextResponse.json(
        { error: "open must be true or false." },
        { status: 400 },
      );
    }

    await setEvidenceCollection({
      applicationId: params.id,
      open: body.open,
      reason: body.reason,
    });

    return NextResponse.json({ ok: true });
  });
}

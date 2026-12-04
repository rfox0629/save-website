import { NextResponse } from "next/server";

import { createReviewerNote } from "@/lib/review";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to save note.", async () => {
    const body = await request.json().catch(() => null);

    await createReviewerNote({
      applicationId: params.id,
      ministryFacing: body?.ministryFacing === true,
      note: body?.note,
      section: body?.section,
    });

    return NextResponse.json({ ok: true });
  });
}

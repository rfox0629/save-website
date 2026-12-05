import { NextResponse } from "next/server";

import { assignReviewer } from "@/lib/review";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to assign reviewer.", async () => {
    const body = await request.json().catch(() => null);

    await assignReviewer({
      applicationId: params.id,
      reviewerId: body?.reviewer_id,
    });

    return NextResponse.json({ ok: true });
  });
}

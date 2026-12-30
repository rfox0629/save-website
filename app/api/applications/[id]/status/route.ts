import { NextResponse } from "next/server";

import { updateApplicationStatus } from "@/lib/review";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to update status.", async () => {
    const body = await request.json().catch(() => null);

    await updateApplicationStatus({
      applicationId: params.id,
      expectedStatus: body?.expected_status,
      status: body?.status,
    });

    return NextResponse.json({ ok: true });
  });
}

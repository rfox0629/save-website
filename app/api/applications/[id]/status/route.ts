import { NextResponse } from "next/server";

import { updateApplicationStatus } from "@/lib/review";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to update status.", async () => {
    const body = await request.json().catch(() => null);

    await updateApplicationStatus({
      applicationId: params.id,
      status: body?.status,
    });

    return NextResponse.json({ ok: true });
  });
}

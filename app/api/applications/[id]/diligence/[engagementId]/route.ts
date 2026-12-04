import { NextResponse } from "next/server";

import { updateDiligenceEngagement } from "@/lib/diligence";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  props: { params: Promise<{ engagementId: string; id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to update the engagement.", async () => {
    const body = await request.json().catch(() => null);

    await updateDiligenceEngagement(
      params.id,
      params.engagementId,
      body ?? { kind: undefined },
    );

    return NextResponse.json({ ok: true });
  });
}

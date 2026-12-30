import { NextResponse } from "next/server";

import { saveDiligenceEngagement } from "@/lib/diligence";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  { params }: { params: { engagementId: string; id: string } },
) {
  return runStaffRoute("Unable to update the engagement.", async () => {
    const body = await request.json().catch(() => null);

    await saveDiligenceEngagement(
      params.id,
      params.engagementId,
      body ?? { kind: undefined },
    );

    return NextResponse.json({ ok: true });
  });
}

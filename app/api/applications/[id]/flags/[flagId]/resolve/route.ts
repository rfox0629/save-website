import { NextResponse } from "next/server";

import { resolveRiskFlag } from "@/lib/review";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  props: { params: Promise<{ flagId: string; id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to resolve flag.", async () => {
    const body = await request.json().catch(() => null);

    await resolveRiskFlag({
      applicationId: params.id,
      flagId: params.flagId,
      resolutionNotes: body?.resolution_notes,
    });

    return NextResponse.json({ ok: true });
  });
}

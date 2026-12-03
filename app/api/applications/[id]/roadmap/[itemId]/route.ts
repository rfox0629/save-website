import { NextResponse } from "next/server";

import { updateRoadmapItem } from "@/lib/roadmap";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  { params }: { params: { id: string; itemId: string } },
) {
  return runStaffRoute("Unable to update the roadmap item.", async () => {
    const body = await request.json().catch(() => null);

    await updateRoadmapItem(params.id, params.itemId, body ?? {});

    return NextResponse.json({ ok: true });
  });
}

import { NextResponse } from "next/server";

import { createRoadmapItem, setFindingsShared } from "@/lib/roadmap";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to save the roadmap item.", async () => {
    const body = await request.json().catch(() => null);

    // Sharing findings with the ministry is a separate decision that happens to
    // live on the same resource; it is never part of adding an item.
    if (body?.action === "set_findings_shared") {
      await setFindingsShared(params.id, Boolean(body?.shared));

      return NextResponse.json({ ok: true, shared: Boolean(body?.shared) });
    }

    await createRoadmapItem(params.id, body ?? {});

    return NextResponse.json({ ok: true });
  });
}

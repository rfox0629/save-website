import { NextResponse } from "next/server";

import { setOwnDisplayName } from "@/lib/staff-profile";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(request: Request) {
  return runStaffRoute("Unable to save your display name.", async () => {
    const body = await request.json().catch(() => null);

    await setOwnDisplayName(body?.displayName);

    return NextResponse.json({ ok: true });
  });
}

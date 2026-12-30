import { NextResponse } from "next/server";

import { inviteStaff } from "@/lib/staff-accounts";
import { runStaffRoute } from "@/lib/staff-route";

/** Invites a staff member (administrators only). */
export async function POST(request: Request) {
  return runStaffRoute("Unable to send the invitation.", async () => {
    const body = await request.json().catch(() => null);

    return NextResponse.json(
      await inviteStaff({
        email: body?.email,
        name: body?.name,
        role: body?.role,
      }),
    );
  });
}

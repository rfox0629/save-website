import { NextResponse } from "next/server";

import { changeStaffAccount } from "@/lib/staff-accounts";
import { runStaffRoute } from "@/lib/staff-route";

/** Changes a staff account (administrators only, and never their own). */
export async function POST(
  request: Request,
  { params }: { params: { userId: string } },
) {
  return runStaffRoute("Unable to change this account.", async () => {
    await changeStaffAccount(
      params.userId,
      await request.json().catch(() => null),
    );

    return NextResponse.json({ ok: true });
  });
}

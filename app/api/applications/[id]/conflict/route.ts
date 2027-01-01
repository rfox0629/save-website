import { NextResponse } from "next/server";

import { declareConflict } from "@/lib/declarations";
import { runStaffRoute } from "@/lib/staff-route";

/** Records a conflict of interest, which closes the assessment to its author. */
export async function POST(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute(
    "Your declaration could not be recorded.",
    async ({ profile, user }) => {
      const body = await request.json().catch(() => null);

      await declareConflict({
        applicationId: params.id,
        profile,
        relationships: body?.relationships,
        user,
      });

      return NextResponse.json({ ok: true });
    },
  );
}

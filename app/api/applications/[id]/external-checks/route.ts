import { NextResponse } from "next/server";

import { saveExternalCheck } from "@/lib/review";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("Unable to save external check.", async () => {
    const body = await request.json().catch(() => null);

    await saveExternalCheck({
      applicationId: params.id,
      checkId: typeof body?.check_id === "string" ? body.check_id : undefined,
      expectedCheckedAt:
        typeof body?.expected_checked_at === "string"
          ? body.expected_checked_at
          : null,
      note: typeof body?.note === "string" ? body.note : undefined,
      scoreImpact:
        body?.score_impact === undefined || body?.score_impact === null
          ? null
          : Number(body.score_impact),
      source: body?.source,
      status: body?.status,
      summary: body?.summary,
    });

    return NextResponse.json({ ok: true });
  });
}

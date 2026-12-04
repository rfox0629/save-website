import { NextResponse } from "next/server";

import { overrideCategoryScore } from "@/lib/review";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  return runStaffRoute("Unable to override score.", async () => {
    const body = await request.json().catch(() => null);

    // The score is passed through as sent: `overrideCategoryScore` decides
    // whether it is a whole number within the category's range.
    await overrideCategoryScore({
      applicationId: params.id,
      category: body?.category,
      note: body?.note,
      score: body?.score,
    });

    return NextResponse.json({ ok: true });
  });
}

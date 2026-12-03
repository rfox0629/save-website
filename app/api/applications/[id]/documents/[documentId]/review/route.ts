import { NextResponse } from "next/server";

import { markDocumentReviewed } from "@/lib/review";
import { runStaffRoute } from "@/lib/staff-route";

export async function POST(
  request: Request,
  { params }: { params: { documentId: string; id: string } },
) {
  return runStaffRoute("Unable to update document.", async () => {
    const body = await request.json().catch(() => null);

    await markDocumentReviewed({
      applicationId: params.id,
      documentId: params.documentId,
      reviewed: Boolean(body?.reviewed),
    });

    return NextResponse.json({ ok: true });
  });
}

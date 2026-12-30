import { NextResponse } from "next/server";

import { openDocument } from "@/lib/review";
import { runStaffRoute } from "@/lib/staff-route";

/** Opens a ministry's document. The opening is recorded before the file is. */
export async function GET(
  _request: Request,
  { params }: { params: { documentId: string; id: string } },
) {
  return runStaffRoute("The document could not be opened.", async () => {
    const response = NextResponse.redirect(
      await openDocument({
        applicationId: params.id,
        documentId: params.documentId,
      }),
    );

    response.headers.set("Cache-Control", "no-store");

    return response;
  });
}

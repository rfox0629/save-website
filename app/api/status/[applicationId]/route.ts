import { NextResponse } from "next/server";

import { getCurrentUserRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

/**
 * Whether SAVE's evaluation of a Complete Application has begun, for the
 * ministry that has just submitted it. Row-level security shows a ministry
 * only its own application.
 */
export async function GET(
  _request: Request,
  { params }: { params: { applicationId: string } },
) {
  const { role, user } = await getCurrentUserRole();

  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 },
    );
  }

  if (role !== "ministry") {
    return NextResponse.json({ error: "Unauthorized." }, { status: 403 });
  }

  const { data: application } = await createClient()
    .from("applications")
    .select("id, status")
    .eq("id", params.applicationId)
    .maybeSingle();

  if (!application) {
    return NextResponse.json(
      { error: "Application not found." },
      { status: 404 },
    );
  }

  return NextResponse.json({
    applicationId: application.id,
    // What an evaluation found is not a stage of the assessment.
    status:
      application.status === "hard_stop" ? "under_review" : application.status,
  });
}

import { NextResponse } from "next/server";

import { generateReviewerSummary } from "@/lib/ai/reviewerSummary";
import { assertNoDeclaredConflict } from "@/lib/declarations";
import { runStaffRoute } from "@/lib/staff-route";
import { createAdminClient } from "@/lib/supabase/admin";

// The AI call inside gives up after AI_CALL_DEADLINE_MS (50 seconds), so staff
// see why it failed rather than the platform ending the request first.
export const maxDuration = 60;

export async function POST(
  _request: Request,
  { params }: { params: { id: string } },
) {
  // Staff only: the synthesis is built from internal notes and diligence and
  // costs a paid AI call.
  return runStaffRoute("Unable to generate AI summary.", async ({ user }) => {
    await assertNoDeclaredConflict(createAdminClient(), params.id, user.id);
    const summary = await generateReviewerSummary(params.id);

    // Founder decision F-7: the AI reviewer summary is a staff aid. Donors
    // read only the approved Brief (lib/donor-brief-view.ts takes no AI
    // summary), so regenerating it changes nothing donors see and does not
    // withdraw approval. If the author later copies its wording into the
    // Brief, that edit withdraws approval like any other.
    return NextResponse.json({
      ok: true,
      revoked: false,
      summary,
    });
  });
}

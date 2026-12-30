import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";

import { ForbiddenError } from "@/lib/access-error";
import { toAssessmentChangeError } from "@/lib/assessment-change";
import { assertNoDeclaredConflict } from "@/lib/declarations";
import { runStaffRoute } from "@/lib/staff-route";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Whether a ministry is listed in the SAVE library.
 *
 * Deliberately separate from publishing a donor brief: completing an
 * assessment is not the same decision as listing the ministry for discovery.
 * Admin only — a reviewer does not decide what SAVE lists.
 */
export async function POST(
  request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute(
    "Unable to change the library listing.",
    async ({ profile, user }) => {
      if (profile?.role !== "admin") {
        throw new ForbiddenError(
          "Only a SAVE administrator can change whether a ministry is listed.",
        );
      }

      const body = (await request.json().catch(() => null)) as {
        visible?: boolean;
      } | null;

      if (typeof body?.visible !== "boolean") {
        return NextResponse.json(
          { error: "visible must be true or false." },
          { status: 400 },
        );
      }

      const admin = createAdminClient();

      if (body.visible) {
        // Listing puts its Brief in front of donors. Taking it down is open.
        const { data: applications, error: readError } = await admin
          .from("applications")
          .select("id")
          .eq("organization_id", params.id);

        if (readError) {
          throw toAssessmentChangeError(readError);
        }
        for (const { id } of applications) {
          await assertNoDeclaredConflict(admin, id, user.id);
        }
      }

      const { error } = await admin
        .from("organizations")
        .update({ library_visible: body.visible })
        .eq("id", params.id);

      if (error) {
        throw toAssessmentChangeError(error);
      }

      revalidatePath("/dashboard");

      return NextResponse.json({ ok: true, visible: body.visible });
    },
  );
}

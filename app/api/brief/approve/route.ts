import { NextResponse } from "next/server";

import {
  AssessmentChangeError,
  buildLiveBrief,
  changeAssessment,
  revalidateAssessment,
  toAssessmentChangeError,
} from "@/lib/assessment-change";
import { toActorIdentity } from "@/lib/attribution";
import {
  BRIEF_CHANGED_MESSAGE,
  CONCERNS_NOT_CONFIRMED_MESSAGE,
} from "@/lib/brief-review";
import { takeDeclaration } from "@/lib/declarations";
import { hasPotentialConcern } from "@/lib/donor-brief-view";
import { runStaffRoute } from "@/lib/staff-route";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/types";

const NO_BRIEF_MESSAGE = "No donor brief exists for this application yet.";

/**
 * Second-reviewer review of a SAVE Brief (founder decisions B3, F-4, F-5, F-7
 * and M-2).
 *
 * The reviewer approves the Brief document exactly as donors will read it, on
 * the score and record they were shown. The request carries the hash of the
 * document and that basis; if either has changed since, nothing is approved.
 * Approval, send-back and withdrawal each happen in one database transaction
 * with their version, the reviewer's conflict-of-interest declaration and
 * their history event.
 */
export async function POST(request: Request) {
  return runStaffRoute(
    "Unable to record the review.",
    async ({ profile, user }) => {
      const body = (await request.json().catch(() => null)) as {
        application_id?: unknown;
        approve?: unknown;
        basis?: unknown;
        concerns_addressed?: unknown;
        content_hash?: unknown;
        declaration?: unknown;
        outcome?: unknown;
        reason?: unknown;
        review_note?: unknown;
      } | null;
      const applicationId = body?.application_id;

      if (!body || typeof applicationId !== "string" || !applicationId) {
        return NextResponse.json(
          { error: "application_id is required." },
          { status: 400 },
        );
      }

      const admin = createAdminClient();
      const actor = toActorIdentity(user, profile);

      // Withdrawing approval is always allowed; granting it is not. Withdrawal
      // returns the brief to never-reviewed rather than pretending a reviewer
      // asked for changes, and the history keeps the version that was approved.
      if (body.approve === false) {
        const { data: brief, error: readError } = await admin
          .from("donor_briefs")
          .select("id")
          .eq("application_id", applicationId)
          .maybeSingle();

        if (readError) {
          throw toAssessmentChangeError(readError);
        }

        if (!brief) {
          throw new AssessmentChangeError(NO_BRIEF_MESSAGE, 404);
        }

        const { error } = await admin.rpc("brief_withdraw_approval", {
          p_actor_email: actor.email,
          p_actor_id: actor.id,
          p_actor_name: actor.name,
          p_brief_id: brief.id,
          p_reason:
            typeof body.reason === "string" && body.reason.trim()
              ? body.reason.trim().slice(0, 1000)
              : "Withdrawn by a SAVE reviewer.",
        });

        if (error) {
          throw toAssessmentChangeError(error);
        }

        revalidateAssessment(applicationId);

        return NextResponse.json({ approved: false, ok: true });
      }

      const isSendBack = body.outcome === "changes_requested";
      const declaration = await takeDeclaration({
        admin,
        applicationId,
        declaration: body.declaration,
        profile,
        required: true,
        role: "second_reviewer",
        stage: isSendBack ? "brief_send_back" : "brief_approval",
        user,
      });

      // Requesting changes is a review that happened and did not approve. It
      // is recorded as its own outcome, with the reviewer's reason, so it can
      // never be mistaken for a brief nobody has looked at.
      if (isSendBack) {
        await changeAssessment(admin, applicationId, () => ({
          call: (plan) =>
            admin.rpc("brief_review_send_back", {
              p_actor: actor,
              p_application_id: applicationId,
              p_declaration: declaration,
              p_note:
                typeof body.review_note === "string" ? body.review_note : "",
              p_plan: plan,
            }),
        }));

        return NextResponse.json({ ok: true, outcome: "changes_requested" });
      }

      const { result } = await changeAssessment(
        admin,
        applicationId,
        (inputs) => {
          const live = buildLiveBrief(inputs);

          if (!live) {
            throw new AssessmentChangeError(NO_BRIEF_MESSAGE, 404);
          }

          // The reviewer approves what they saw. If it is not what is there
          // now, nothing is approved.
          if (body.content_hash !== live.hash) {
            throw new AssessmentChangeError(BRIEF_CHANGED_MESSAGE, 409);
          }

          if (
            hasPotentialConcern(live.document.externalChecks.rows) &&
            body.concerns_addressed !== true
          ) {
            throw new AssessmentChangeError(
              CONCERNS_NOT_CONFIRMED_MESSAGE,
              400,
            );
          }

          return {
            call: (plan) =>
              admin.rpc("brief_review_approve", {
                p_actor: actor,
                p_application_id: applicationId,
                p_basis: (body.basis ?? null) as Json,
                p_declaration: declaration,
                p_plan: plan,
              }),
          };
        },
      );

      return NextResponse.json({
        approved: true,
        ok: true,
        version: result.version,
      });
    },
  );
}

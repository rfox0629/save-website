import { NextResponse } from "next/server";

import { accessErrorStatus } from "@/lib/access-error";
import { buildActorSnapshot, toActorIdentity } from "@/lib/attribution";
import { canApproveBrief } from "@/lib/brief-author";
import {
  assertReviewNote,
  BRIEF_CHANGED_MESSAGE,
  CONCERN_WITHOUT_CAUTION_MESSAGE,
  CONCERNS_NOT_CONFIRMED_MESSAGE,
} from "@/lib/brief-review";
import {
  buildLiveBriefDocument,
  ensureBriefVersion,
  recordBriefEvent,
} from "@/lib/brief-versions";
import {
  DeclarationError,
  declarationErrorStatus,
  parseDeclaration,
  requireClearDeclaration,
} from "@/lib/declarations";
import { hasPotentialConcern } from "@/lib/donor-brief-view";
import { requireReviewerMutationAccess } from "@/lib/review";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Applications, DonorBrief } from "@/lib/supabase/types";

class ConflictError extends Error {}

/**
 * Second-reviewer review of a SAVE Brief (founder decisions B3, F-4, F-5, F-7).
 *
 * The reviewer approves the Brief document exactly as donors will read it.
 * The request carries the hash of the document the reviewer saw; if the Brief
 * has changed since, nothing is approved. Approval records the version, and
 * donors read that version only. A send-back and a withdrawal are recorded in
 * the same history. Each approval and send-back needs the reviewer's
 * conflict-of-interest declaration.
 */
export async function POST(request: Request) {
  try {
    const { profile, user } = await requireReviewerMutationAccess();
    const body = (await request.json().catch(() => null)) as {
      application_id?: string;
      approve?: boolean;
      concerns_addressed?: unknown;
      content_hash?: unknown;
      declaration?: unknown;
      outcome?: string;
      reason?: unknown;
      review_note?: string;
    } | null;

    if (!body?.application_id) {
      return NextResponse.json(
        { error: "application_id is required." },
        { status: 400 },
      );
    }

    const admin = createAdminClient();
    const actor = toActorIdentity(user, profile);

    const { data: brief } = await admin
      .from("donor_briefs")
      .select("*")
      .eq("application_id", body.application_id)
      .order("generated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const resolvedBrief = brief as DonorBrief | null;

    if (!resolvedBrief) {
      return NextResponse.json(
        { error: "No donor brief exists for this application yet." },
        { status: 404 },
      );
    }

    // Withdrawing approval is always allowed; granting it is not. Withdrawal
    // returns the brief to never-reviewed rather than pretending a reviewer
    // asked for changes, and the history keeps the version that was approved.
    if (body.approve === false) {
      if (!resolvedBrief.approved_by) {
        return NextResponse.json({ approved: false, ok: true });
      }

      const { error } = await admin
        .from("donor_briefs")
        .update({
          approved_at: null,
          approved_by: null,
          approved_version_id: null,
          published: false,
          review_outcome: null,
        })
        .eq("id", resolvedBrief.id);

      if (error) {
        throw new Error(error.message);
      }

      const reason =
        typeof body.reason === "string" && body.reason.trim()
          ? body.reason.trim().slice(0, 1000)
          : "Withdrawn by a SAVE reviewer.";

      await recordBriefEvent({
        actor,
        admin,
        brief: resolvedBrief,
        event: "withdrawn",
        reason,
        versionId: resolvedBrief.approved_version_id,
      });

      return NextResponse.json({ approved: false, ok: true });
    }

    const isSendBack = body.outcome === "changes_requested";

    // Fails closed: an authorless brief has no independent second reviewer to
    // be, and the snapshot keeps the gate standing once the live identity goes.
    const decision = canApproveBrief(resolvedBrief, user.id);

    if (!decision.allowed) {
      return NextResponse.json({ error: decision.reason }, { status: 400 });
    }

    // The declaration is checked for shape before anything is written.
    if (!parseDeclaration(body.declaration)) {
      throw new DeclarationError();
    }

    const note = isSendBack ? assertReviewNote(body.review_note) : null;

    const { data: application } = await admin
      .from("applications")
      .select("*")
      .eq("id", body.application_id)
      .maybeSingle();
    const resolvedApplication = application as Applications | null;

    if (!resolvedApplication) {
      return NextResponse.json(
        { error: "Application not found." },
        { status: 404 },
      );
    }

    const live = await buildLiveBriefDocument(
      admin,
      resolvedApplication,
      resolvedBrief,
    );

    if (!live) {
      throw new Error("The Brief could not be built from the record.");
    }

    // The reviewer approves what they saw. If it is not what is there now,
    // nothing is approved.
    if (!isSendBack && body.content_hash !== live.hash) {
      throw new ConflictError(BRIEF_CHANGED_MESSAGE);
    }

    if (!isSendBack && hasPotentialConcern(live.document.externalChecks.rows)) {
      if (live.document.cautions.length === 0) {
        return NextResponse.json(
          { error: CONCERN_WITHOUT_CAUTION_MESSAGE },
          { status: 400 },
        );
      }

      if (body.concerns_addressed !== true) {
        return NextResponse.json(
          { error: CONCERNS_NOT_CONFIRMED_MESSAGE },
          { status: 400 },
        );
      }
    }

    // The version is the author's wording as it stands: attributed to the
    // author, not to the reviewer recording it.
    const version = await ensureBriefVersion({
      actor: resolvedBrief.generated_actor_id
        ? {
            email: resolvedBrief.generated_actor_email,
            id: resolvedBrief.generated_actor_id,
            name: resolvedBrief.generated_actor_name,
          }
        : null,
      admin,
      brief: resolvedBrief,
      document: live.document,
      hash: live.hash,
      reason: "Submitted for second-reviewer review",
    });

    await requireClearDeclaration({
      admin,
      applicationId: body.application_id,
      applicationStatus: resolvedApplication.status,
      briefVersionId: version.id,
      declaration: body.declaration,
      everyTime: true,
      profile,
      role: "second_reviewer",
      stage: isSendBack ? "brief_send_back" : "brief_approval",
      user,
    });

    const now = new Date().toISOString();

    // Requesting changes is a review that happened and did not approve. It is
    // recorded as its own outcome, with the reviewer's reason, so it can never
    // be mistaken for a brief nobody has looked at.
    if (isSendBack) {
      const { error } = await admin
        .from("donor_briefs")
        .update({
          approved_at: null,
          approved_by: null,
          approved_version_id: null,
          published: false,
          review_note: note,
          review_outcome: "changes_requested",
          reviewed_at: now,
          reviewed_by: user.id,
          ...buildActorSnapshot("reviewed", actor),
        })
        .eq("id", resolvedBrief.id);

      if (error) {
        throw new Error(error.message);
      }

      await recordBriefEvent({
        actor,
        admin,
        brief: resolvedBrief,
        event: "changes_requested",
        reason: note,
        versionId: version.id,
      });

      return NextResponse.json({ ok: true, outcome: "changes_requested" });
    }

    const { error } = await admin
      .from("donor_briefs")
      .update({
        approved_at: now,
        approved_by: user.id,
        approved_version_id: version.id,
        // Approving clears a previous request for changes: the outcome
        // describes the brief as it stands now.
        review_note: null,
        review_outcome: "approved",
        reviewed_at: now,
        reviewed_by: user.id,
        ...buildActorSnapshot("approved", actor),
        ...buildActorSnapshot("reviewed", actor),
      })
      .eq("id", resolvedBrief.id);

    if (error) {
      throw new Error(error.message);
    }

    await recordBriefEvent({
      actor,
      admin,
      brief: resolvedBrief,
      event: "approved",
      reason: null,
      versionId: version.id,
    });

    return NextResponse.json({
      approved: true,
      ok: true,
      version: version.version,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Unable to record approval.",
      },
      {
        status:
          accessErrorStatus(error) ??
          declarationErrorStatus(error) ??
          (error instanceof ConflictError ? 409 : 400),
      },
    );
  }
}

import { NextResponse } from "next/server";

import { accessErrorStatus } from "@/lib/access-error";
import { buildActorSnapshot, toActorIdentity } from "@/lib/attribution";

import {
  getMaterialBriefChanges,
  revokeBriefApprovalForMaterialChange,
} from "@/lib/brief-approval";
import { canPublish } from "@/lib/brief-review";
import { requireReviewerMutationAccess } from "@/lib/review";
import { getRequestBaseUrl } from "@/lib/site-url";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Applications,
  DonorBrief,
  Organizations,
} from "@/lib/supabase/types";

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export async function POST(request: Request) {
  try {
    const { profile, user } = await requireReviewerMutationAccess();
    const body = (await request.json().catch(() => null)) as {
      application_id?: string;
      cautions?: string[];
      commendations?: string[];
      headline?: string;
      include_voice_alignment?: boolean;
      ministry_description?: string;
      published?: boolean;
      recommendation_level?: string;
    } | null;

    if (!body?.application_id) {
      return NextResponse.json(
        { error: "application_id is required." },
        { status: 400 },
      );
    }

    const admin = createAdminClient();
    const db = admin;
    const { data: application } = await admin
      .from("applications")
      .select("id, organization_id")
      .eq("id", body.application_id)
      .maybeSingle();
    const resolvedApplication = application as Pick<
      Applications,
      "id" | "organization_id"
    > | null;

    if (!resolvedApplication) {
      return NextResponse.json(
        { error: "Application not found." },
        { status: 404 },
      );
    }

    const { data: organization } = await admin
      .from("organizations")
      .select("legal_name")
      .eq("id", resolvedApplication.organization_id)
      .maybeSingle();
    const resolvedOrganization = organization as Pick<
      Organizations,
      "legal_name"
    > | null;

    const filteredCommendations = (body.commendations ?? []).filter((item) =>
      item.trim(),
    );
    const filteredCautions = (body.cautions ?? []).filter((item) =>
      item.trim(),
    );
    const slugBase = slugify(
      `${resolvedOrganization?.legal_name ?? "save"}-${body.headline ?? "brief"}`,
    );
    const generatedSlug = `${slugBase || "save-brief"}-${body.application_id.slice(0, 6)}`;
    const now = new Date().toISOString();

    const { data: existingBrief } = await admin
      .from("donor_briefs")
      .select("*")
      .eq("application_id", body.application_id)
      .order("generated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const resolvedExistingBrief = existingBrief as DonorBrief | null;

    // What would this save change in donor-facing content? Worked out before
    // any gate, because publishing is not an exemption: content that changed
    // after approval was not approved.
    const materialChanges = resolvedExistingBrief
      ? getMaterialBriefChanges(resolvedExistingBrief, {
          cautions: filteredCautions,
          commendations: filteredCommendations,
          headline: body.headline ?? null,
          include_voice_alignment: Boolean(body.include_voice_alignment),
          ministry_description: body.ministry_description ?? null,
          recommendation_level: body.recommendation_level ?? null,
        })
      : [];

    // Founder decision B3: nothing becomes donor-visible on one reviewer's say-so.
    // Only a save that makes the brief newly public is a publication. Saving a
    // brief that is already live carries `published: true` along with it; an
    // edit to its donor-facing content is saved and then revoked below, which
    // takes it off the site until a second reviewer approves the new version.
    const isPublishing =
      Boolean(body.published) && !resolvedExistingBrief?.published;

    // Publication needs both gates — an independently approved brief and a
    // recorded SAVE decision. Neither implies the other, and neither publishes
    // anything by happening.
    if (isPublishing) {
      const approvedBy = resolvedExistingBrief?.approved_by ?? null;

      const { data: applicationRow } = await admin
        .from("applications")
        .select("decision")
        .eq("id", body.application_id)
        .maybeSingle();

      const publishGate = canPublish({
        brief: resolvedExistingBrief,
        decision:
          (applicationRow as { decision: string | null } | null)?.decision ??
          null,
      });

      if (!publishGate.allowed) {
        return NextResponse.json(
          { error: publishGate.reason },
          { status: 400 },
        );
      }

      if (materialChanges.length > 0) {
        return NextResponse.json(
          {
            error: `This brief has changed since it was approved (${materialChanges.join(", ")}). Save it as a draft and have a second reviewer approve the new version before publishing.`,
          },
          { status: 400 },
        );
      }

      if (approvedBy === user.id) {
        return NextResponse.json(
          {
            error:
              "The reviewer who approved this brief cannot also be the one who publishes it.",
          },
          { status: 400 },
        );
      }
    }

    const payload = {
      application_id: body.application_id,
      cautions: filteredCautions,
      commendations: filteredCommendations,
      // Authorship follows the content. A save that changes nothing donors
      // read (or only publishes) keeps the existing author, so a colleague's
      // no-op save cannot make the real author eligible to approve their own
      // words.
      ...(resolvedExistingBrief && materialChanges.length === 0
        ? {}
        : {
            generated_at: now,
            generated_by: user.id,
            ...buildActorSnapshot("generated", toActorIdentity(user, profile)),
          }),
      headline: body.headline ?? null,
      include_voice_alignment: Boolean(body.include_voice_alignment),
      ministry_description: body.ministry_description ?? null,
      pdf_path: null,
      published: Boolean(body.published),
      published_at: body.published
        ? isPublishing
          ? now
          : (resolvedExistingBrief?.published_at ?? now)
        : null,
      recommendation_level: body.recommendation_level ?? null,
      slug: resolvedExistingBrief?.slug ?? generatedSlug,
    };

    // Founder decision: a material donor-facing edit after second-reviewer
    // approval revokes that approval (materialChanges, computed above). The
    // publish action itself is never a material edit.
    const query = resolvedExistingBrief?.id
      ? db
          .from("donor_briefs")
          .update(payload)
          .eq("id", resolvedExistingBrief.id)
      : db.from("donor_briefs").insert(payload);

    const { error } = await query;

    if (error) {
      throw new Error(error.message);
    }

    let revocation = null;
    if (materialChanges.length > 0) {
      const result = await revokeBriefApprovalForMaterialChange(
        body.application_id,
        `donor-facing content changed (${materialChanges.join(", ")})`,
      );
      if (result.revoked) {
        revocation = {
          changed: materialChanges,
          message:
            "This edit changed donor-facing content, so the second-reviewer approval was revoked and the brief is no longer live to donors. It needs approving again.",
          wasPublished: result.wasPublished,
        };
      }
    }

    const baseUrl = await getRequestBaseUrl();
    const publicSlug = payload.slug ?? resolvedExistingBrief?.slug ?? null;

    return NextResponse.json({
      ok: true,
      published: revocation ? false : payload.published,
      public_slug: publicSlug,
      public_url:
        payload.published && publicSlug && !revocation
          ? `${baseUrl}/donors/${publicSlug}`
          : null,
      revocation,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Unable to save brief.",
      },
      { status: accessErrorStatus(error) ?? 400 },
    );
  }
}

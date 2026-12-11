import { NextResponse } from "next/server";

import { accessErrorStatus } from "@/lib/access-error";
import { buildActorSnapshot, toActorIdentity } from "@/lib/attribution";

import { getMaterialBriefChanges } from "@/lib/brief-approval";
import { canPublish } from "@/lib/brief-review";
import {
  BriefChangedError,
  buildLiveBriefDocument,
  getLatestBriefVersion,
  ReviewActionError,
  saveBriefEditAtomically,
} from "@/lib/brief-versions";
import {
  declarationErrorStatus,
  requireClearDeclaration,
} from "@/lib/declarations";
import { requireReviewerMutationAccess } from "@/lib/review";
import { formatWithdrawalMessage } from "@/lib/brief-review";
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
      declaration?: unknown;
      headline?: string;
      include_voice_alignment?: boolean;
      ministry_description?: string;
      published?: boolean;
      recommendation_level?: string;
      voice_alignment_statement?: string | null;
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
    const voiceAlignmentStatement =
      typeof body.voice_alignment_statement === "string" &&
      body.voice_alignment_statement.trim()
        ? body.voice_alignment_statement.trim()
        : null;

    // Decision F-4: donors read Voice Alignment only in the author's own
    // words. Including the section without them would publish nothing, or
    // the AI's synthesis, neither of which a person stood behind.
    if (body.include_voice_alignment && !voiceAlignmentStatement) {
      return NextResponse.json(
        {
          error:
            "Write the Voice Alignment statement for donors, or leave Voice Alignment out of the Brief.",
        },
        { status: 400 },
      );
    }

    if (voiceAlignmentStatement && voiceAlignmentStatement.length > 2000) {
      return NextResponse.json(
        {
          error: "Keep the Voice Alignment statement under 2,000 characters.",
        },
        { status: 400 },
      );
    }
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
          voice_alignment_statement: voiceAlignmentStatement,
        })
      : [];
    const changesWording = !resolvedExistingBrief || materialChanges.length > 0;

    // Founder decision B3: nothing becomes donor-visible on one reviewer's say-so.
    // Only a save that makes the brief newly public is a publication. Saving a
    // brief that is already live carries `published: true` along with it; an
    // edit to its donor-facing content is saved and then revoked below, which
    // takes it off the site until a second reviewer approves the new version.
    const isPublishing =
      Boolean(body.published) && !resolvedExistingBrief?.published;

    // Publishing never carries an edit: changed wording was not approved.
    if (isPublishing && materialChanges.length > 0) {
      return NextResponse.json(
        {
          error: `This brief has changed since it was approved (${materialChanges.join(", ")}). Save it as a draft and have a second reviewer approve the new version before publishing.`,
        },
        { status: 400 },
      );
    }

    // Conflict of interest: the author declares before writing the Brief's
    // wording (once per application), and the assessment lead before
    // publishing it (every time). Both are checked before anything changes.
    const latestVersion = resolvedExistingBrief
      ? await getLatestBriefVersion(admin, resolvedExistingBrief.id)
      : null;

    if (changesWording) {
      await requireClearDeclaration({
        admin,
        applicationId: body.application_id,
        applicationStatus: resolvedApplication.status,
        briefVersionId: latestVersion?.id ?? null,
        declaration: body.declaration,
        everyTime: false,
        profile,
        role: "brief_author",
        stage: "brief_authoring",
        user,
      });
    }

    if (isPublishing) {
      await requireClearDeclaration({
        admin,
        applicationId: body.application_id,
        applicationStatus: resolvedApplication.status,
        briefVersionId: resolvedExistingBrief?.approved_version_id ?? null,
        declaration: body.declaration,
        everyTime: true,
        profile,
        role: "assessment_lead",
        stage: "publication",
        user,
      });
    }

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

      // Donors read the approved version. If the Brief as it stands no longer
      // matches it (its checks, diligence or organization facts moved since),
      // it needs approving again before it can be published.
      if (resolvedExistingBrief) {
        const live = await buildLiveBriefDocument(
          admin,
          resolvedApplication,
          resolvedExistingBrief,
        );
        const approvedVersion = resolvedExistingBrief.approved_version_id
          ? latestVersion?.id === resolvedExistingBrief.approved_version_id
            ? latestVersion
            : null
          : null;

        if (
          !live ||
          !approvedVersion ||
          approvedVersion.content_hash !== live.hash
        ) {
          return NextResponse.json(
            {
              error:
                "The Brief no longer matches the version that was approved. A second reviewer must approve it again before it is published.",
            },
            { status: 400 },
          );
        }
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
      published: materialChanges.length > 0 ? false : Boolean(body.published),
      published_at:
        materialChanges.length === 0 && body.published
          ? isPublishing
            ? now
            : (resolvedExistingBrief?.published_at ?? now)
          : null,
      recommendation_level: body.recommendation_level ?? null,
      slug: resolvedExistingBrief?.slug ?? generatedSlug,
      voice_alignment_statement: voiceAlignmentStatement,
    };

    // Founder decision: a material donor-facing edit after second-reviewer
    // approval withdraws that approval (USA-380). The edit, its version and
    // the withdrawal are saved in ONE transaction (brief_save_edit), under the
    // Brief's row lock that approval also takes:
    //   * an approval that committed first no longer names the latest
    //     version, so it is withdrawn here, with its history event;
    //   * an approval that comes after is refused, because it names a version
    //     that is no longer the latest;
    //   * if anything fails, nothing is saved.
    const reason =
      materialChanges.length > 0
        ? `donor-facing content changed (${materialChanges.join(", ")})`
        : resolvedExistingBrief
          ? "the record around the Brief changed since its last version"
          : "First draft";
    const actor = toActorIdentity(user, profile);
    const fields: Omit<typeof payload, "application_id"> = { ...payload };
    delete (fields as { application_id?: string }).application_id;

    let briefId = resolvedExistingBrief?.id ?? null;
    let draft = resolvedExistingBrief
      ? ({ ...resolvedExistingBrief, ...fields } as DonorBrief)
      : null;

    if (!briefId) {
      // A new Brief has no approval to protect: insert it, then record its
      // first version below.
      const { data: inserted, error } = await db
        .from("donor_briefs")
        .insert(payload)
        .select("*")
        .single();

      if (error || !inserted) {
        throw new Error(error?.message ?? "Unable to save brief.");
      }

      briefId = (inserted as DonorBrief).id;
      draft = inserted as DonorBrief;
    }

    const live = await buildLiveBriefDocument(
      admin,
      resolvedApplication,
      draft as DonorBrief,
    );

    if (!live) {
      throw new Error("The Brief could not be built, so nothing was saved.");
    }

    const saved = await saveBriefEditAtomically({
      actor,
      admin,
      briefId,
      document: live.document,
      expectedVersionId: resolvedExistingBrief
        ? (latestVersion?.id ?? null)
        : null,
      fields: resolvedExistingBrief ? fields : {},
      hash: live.hash,
      reason,
    });

    const revocation = saved.revoked
      ? {
          changed: materialChanges,
          message: formatWithdrawalMessage(new Date(), reason),
          wasPublished: saved.wasPublished,
        }
      : null;

    const baseUrl = getRequestBaseUrl();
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
      {
        status:
          accessErrorStatus(error) ??
          declarationErrorStatus(error) ??
          (error instanceof BriefChangedError
            ? 409
            : error instanceof ReviewActionError
              ? 500
              : 400),
      },
    );
  }
}

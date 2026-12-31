import { NextResponse } from "next/server";
import { z } from "zod";

import {
  AssessmentChangeError,
  changeAssessment,
  revalidateAssessment,
  toAssessmentChangeError,
} from "@/lib/assessment-change";
import { toActorIdentity } from "@/lib/attribution";
import type { BriefWording } from "@/lib/brief-document-inputs";
import { formatWithdrawalMessage, toShownApproval } from "@/lib/brief-review";
import {
  BRIEF_FIELD_LABEL,
  getBriefChanges,
  RECOMMENDATION_LEVELS,
  toBriefWording,
} from "@/lib/brief-shared";
import { assertNoDeclaredConflict, takeDeclaration } from "@/lib/declarations";
import { getBriefShareUrl } from "@/lib/site-url";
import { runStaffRoute } from "@/lib/staff-route";
import { createAdminClient } from "@/lib/supabase/admin";

const MAX_STATEMENT = 2000;

const wordingSchema = z.object({
  cautions: z.array(z.string()).nullable(),
  commendations: z.array(z.string()).nullable(),
  headline: z.string().nullable(),
  include_voice_alignment: z.boolean(),
  ministry_description: z.string().nullable(),
  rationale: z.string().nullable(),
  recommendation_level: z.enum(RECOMMENDATION_LEVELS).nullable(),
  voice_alignment_statement: z.string().nullable(),
});

const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    application_id: z.string(),
    declaration: z.unknown(),
    /** The wording the author started from: null for a first draft. */
    expected: wordingSchema.nullable(),
    wording: wordingSchema,
  }),
  z.object({
    action: z.literal("publish"),
    application_id: z.string(),
    /** The approval the person publishing was shown. */
    approved_at: z.unknown(),
    declaration: z.unknown(),
  }),
  z.object({
    action: z.literal("unpublish"),
    application_id: z.string(),
    reason: z.string().nullish(),
  }),
]);

type AdminClient = ReturnType<typeof createAdminClient>;

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** The wording to save, or why it cannot be saved as written. */
function checkWording(wording: BriefWording): BriefWording {
  const saved = toBriefWording(wording);

  // Decision F-4: donors read Voice Alignment only in the author's own words.
  // Including the section without them would publish nothing, or the AI's
  // synthesis, neither of which a person stood behind.
  if (saved.include_voice_alignment && !saved.voice_alignment_statement) {
    throw new AssessmentChangeError(
      "Write the Voice Alignment statement for donors, or leave Voice Alignment out of the Brief.",
      400,
    );
  }

  if ((saved.voice_alignment_statement ?? "").length > MAX_STATEMENT) {
    throw new AssessmentChangeError(
      "Keep the Voice Alignment statement under 2,000 characters.",
      400,
    );
  }

  if ((saved.rationale ?? "").length > MAX_STATEMENT) {
    throw new AssessmentChangeError(
      "Keep the recommendation rationale under 2,000 characters.",
      400,
    );
  }

  return saved;
}

function publicUrl(published: boolean, slug: string | null) {
  return published && slug ? getBriefShareUrl(slug) : null;
}

async function readBriefRow(admin: AdminClient, applicationId: string) {
  const { data, error } = await admin
    .from("donor_briefs")
    .select(
      "cautions, commendations, headline, include_voice_alignment, ministry_description, rationale, recommendation_level, voice_alignment_statement, generated_actor_name, generated_actor_email, generated_at, published, slug",
    )
    .eq("application_id", applicationId)
    .maybeSingle();

  if (error) {
    throw new Error("The Brief could not be read. Reload the page.");
  }

  return data;
}

/**
 * Saves, publishes and unpublishes a SAVE Brief. Each is one database
 * transaction (USA-381): the wording, its version, any withdrawal of approval
 * and its history event are saved together or not at all.
 *
 * - An edit to approved wording withdraws the approval and unpublishes
 *   (decision F-7), so a published Brief is always the one approved.
 * - Publishing never carries an edit. It needs the second reviewer's approval
 *   of the Brief as it stands, SAVE's formal decision, and someone other than
 *   the approver (decision B3).
 * - An author whose starting point is out of date gets 409 and what is saved
 *   now, so that their own text is never lost and never overwrites unseen work.
 */
export async function POST(request: Request) {
  return runStaffRoute("Unable to save brief.", async ({ profile, user }) => {
    const parsed = requestSchema.safeParse(
      await request.json().catch(() => null),
    );

    // An editor opened before this version sends no starting point. It is told
    // to reload rather than allowed to overwrite what it never saw.
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            "This editor is out of date. Copy any unsaved text, then reload the page.",
        },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const applicationId = input.application_id;
    const admin = createAdminClient();
    const actor = toActorIdentity(user, profile);

    if (input.action === "unpublish") {
      // Taking a Brief down never depends on anything else being in order.
      const { data, error } = await admin.rpc("brief_set_published", {
        p_actor: actor,
        p_application_id: applicationId,
        p_approved_at: null,
        p_declaration: null,
        p_plan: null,
        p_published: false,
        p_reason: input.reason ?? null,
      });

      if (error) {
        throw toAssessmentChangeError(error);
      }

      revalidateAssessment(applicationId);

      return NextResponse.json({
        ok: true,
        public_slug: (data as { slug: string | null }).slug,
        public_url: null,
        published: false,
      });
    }

    if (input.action === "publish") {
      const declaration = await takeDeclaration({
        admin,
        applicationId,
        declaration: input.declaration,
        profile,
        required: true,
        role: "assessment_lead",
        stage: "publication",
        user,
      });
      const { result } = await changeAssessment(admin, applicationId, () => ({
        call: (plan) =>
          admin.rpc("brief_set_published", {
            p_actor: actor,
            p_application_id: applicationId,
            p_approved_at: toShownApproval(input.approved_at),
            p_declaration: declaration,
            p_plan: plan,
            p_published: true,
            p_reason: null,
          }),
      }));
      const slug = result.slug as string | null;

      return NextResponse.json({
        ok: true,
        public_slug: slug,
        public_url: publicUrl(true, slug),
        published: true,
      });
    }

    // Before anything is compared: a refusal must not carry the Brief's wording.
    await assertNoDeclaredConflict(admin, applicationId, user.id);

    const { expected } = input;
    const wording = checkWording(input.wording);
    const changes = getBriefChanges(expected, wording);
    // A save that changes nothing donors read is not a new wording, so its
    // author and any approval stay as they are.
    const saved = expected && changes.length === 0 ? expected : wording;
    const reason = !expected
      ? "First draft"
      : changes.length > 0
        ? `donor-facing content changed (${changes.map((field) => BRIEF_FIELD_LABEL[field]).join(", ")})`
        : "the record around the Brief changed since its last version";
    const declaration = await takeDeclaration({
      admin,
      applicationId,
      declaration: input.declaration,
      profile,
      required: false,
      role: "brief_author",
      stage: "brief_authoring",
      user,
    });

    try {
      const { revoked, wasPublished } = await changeAssessment(
        admin,
        applicationId,
        (inputs) => ({
          call: (plan) =>
            admin.rpc("brief_save", {
              p_actor: actor,
              p_application_id: applicationId,
              p_declaration: declaration,
              p_expected: expected,
              p_plan: plan,
              p_reason: reason,
              p_slug: `${slugify(`${inputs.organization.name}-${saved.headline ?? "brief"}`) || "save-brief"}-${applicationId.slice(0, 6)}`,
              p_wording: saved,
            }),
          inputs:
            saved === expected
              ? inputs
              : {
                  ...inputs,
                  brief: { ...saved, generated_at: new Date().toISOString() },
                },
        }),
      );
      const brief = await readBriefRow(admin, applicationId);
      const published = Boolean(brief?.published);

      return NextResponse.json({
        ok: true,
        public_slug: brief?.slug ?? null,
        public_url: publicUrl(published, brief?.slug ?? null),
        published,
        revocation: revoked
          ? {
              changed: changes.map((field) => BRIEF_FIELD_LABEL[field]),
              message: formatWithdrawalMessage(new Date(), reason),
              wasPublished,
            }
          : null,
        wording: saved,
      });
    } catch (error) {
      if (!(error instanceof AssessmentChangeError) || error.status !== 409) {
        throw error;
      }

      const brief = await readBriefRow(admin, applicationId);

      return NextResponse.json(
        {
          current: brief ? wordingSchema.parse(brief) : null,
          error: error.message,
          updatedAt: brief?.generated_at ?? null,
          updatedBy:
            brief?.generated_actor_name ??
            brief?.generated_actor_email ??
            "A SAVE reviewer",
        },
        { status: 409 },
      );
    }
  });
}

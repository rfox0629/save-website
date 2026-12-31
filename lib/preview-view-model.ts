import "server-only";

import type { Demonstration, PreviewStage } from "@/lib/preview-demonstration";
import { getOrganizationLocation } from "@/lib/brief-shared";
import {
  buildDonorBriefDocument,
  buildPublicBriefSummary,
  buildPublishedBriefCard,
  type BriefDocumentContext,
  type DonorBriefDocument,
  type PublicBriefSummary,
  type PublishedBriefCard,
} from "@/lib/donor-brief-view";
import type {
  Applications,
  DonorBrief,
  Organizations,
} from "@/lib/supabase/types";
import {
  getAssessmentValidity,
  toBriefValidity,
  type BriefValidity,
} from "@/lib/validity";

/**
 * Builds the records the real SAVE components render from a ministry's
 * demonstration content. Nothing here is written anywhere: these objects exist
 * for one server render and carry no approval, publication or decision. The
 * identifiers are fixed placeholders that match no real row.
 */
export const DEMONSTRATION_SLUG = "demonstration";
const DEMO_ID = "00000000-0000-4000-8000-00000000d3e0";
const DEMO_ORGANIZATION_ID = "00000000-0000-4000-8000-00000000d3e1";

/**
 * What every preview renders: one organization and, where there is one, its
 * application. A Platform Preview link reads the real organization; the
 * public preview builds both from its sanitized content and reads no record.
 */
export type PreviewSubject = {
  application: Pick<
    Applications,
    "created_at" | "cycle_year" | "id" | "status" | "updated_at"
  > | null;
  organization: Organizations;
};

/** The public preview's subject, built only from its demonstration content. */
export function publicPreviewSubject(
  demo: Demonstration,
  stage: PreviewStage = "demo",
): PreviewSubject | null {
  const org = demo.organization;
  if (!org) {
    return null;
  }

  const now = new Date().toISOString();
  return {
    application: {
      created_at: now,
      cycle_year: new Date().getFullYear(),
      id: DEMO_ID,
      // The demonstration walks the whole lifecycle, so its simulated
      // application has reached a decision. The Current Stage shows the real
      // position, which has not passed the unsubmitted inquiry.
      status: stage === "current" ? "draft" : "approved",
      updated_at: now,
    },
    organization: {
      assigned_reviewer_id: null,
      countries: org.countries,
      created_at: now,
      dba_name: org.dba_name,
      ein: org.ein,
      entity_type: org.entity_type,
      geographic_scope: org.geographic_scope,
      id: DEMO_ORGANIZATION_ID,
      legal_name: org.legal_name,
      library_visible: false,
      notes: null,
      primary_focus: org.primary_focus,
      state_of_incorporation: org.state_of_incorporation,
      status: "demonstration",
      updated_at: now,
      website_url: org.website_url,
      year_founded: org.year_founded,
    },
  };
}

export function demonstrationBrief(
  preview: PreviewSubject,
  demo: Demonstration,
): DonorBrief | null {
  if (!demo.brief) {
    return null;
  }

  const brief: DonorBrief = {
    application_id: preview.application?.id ?? DEMO_ID,
    approved_actor_email: null,
    approved_actor_id: null,
    approved_actor_name: null,
    approved_at: null,
    approved_by: null,
    approved_version_id: null,
    cautions: demo.brief.cautions,
    commendations: demo.brief.commendations,
    generated_actor_email: null,
    generated_actor_id: null,
    generated_actor_name: null,
    // The day the preview is viewed: a demonstration has no real draft date.
    generated_at: new Date().toISOString(),
    generated_by: null,
    headline: demo.brief.headline,
    id: DEMO_ID,
    include_voice_alignment: false,
    ministry_description: demo.brief.ministry_description,
    pdf_path: null,
    published: false,
    published_at: null,
    rationale: null,
    recommendation_level: demo.brief.recommendation_level,
    review_note: null,
    review_outcome: null,
    reviewed_actor_email: null,
    reviewed_actor_id: null,
    reviewed_actor_name: null,
    reviewed_at: null,
    reviewed_by: null,
    slug: DEMONSTRATION_SLUG,
    voice_alignment_statement: null,
  };
  return brief;
}

/**
 * The context a demonstration Brief is built in. A demonstration ran no
 * external check and has no record, so every check reads "Not performed" and
 * the diligence panel is left out: the preview never claims work that was not
 * done.
 */
export function demonstrationBriefContext(
  preview: PreviewSubject,
): BriefDocumentContext {
  return {
    checks: [],
    diligence: null,
    organization: {
      focus: preview.organization.primary_focus ?? [],
      founded: preview.organization.year_founded ?? null,
      location: getOrganizationLocation(preview.organization),
      name: preview.organization.legal_name,
    },
  };
}

/** The demonstration Brief, as the one SAVE Brief component renders it. */
export function demonstrationBriefDocument(
  preview: PreviewSubject,
  demo: Demonstration,
): DonorBriefDocument | null {
  const brief = demonstrationBrief(preview, demo);

  if (!brief) {
    return null;
  }

  return buildDonorBriefDocument(demonstrationBriefContext(preview), {
    cautions: brief.cautions,
    commendations: brief.commendations,
    generated_at: brief.generated_at,
    headline: brief.headline,
    include_voice_alignment: false,
    ministry_description: brief.ministry_description,
    rationale: brief.rationale,
    recommendation_level: brief.recommendation_level,
    voice_alignment_statement: null,
  });
}

/**
 * The dates a demonstration shows: as if SAVE had decided today. A real Brief
 * takes them from its formal decision (M-5).
 */
export function demonstrationValidity(): BriefValidity {
  return toBriefValidity(getAssessmentValidity(new Date().toISOString()))!;
}

/** What a visitor without an account would read of the demonstration (M-12). */
export function demonstrationBriefSummary(
  preview: PreviewSubject,
  demo: Demonstration,
): PublicBriefSummary | null {
  const document = demonstrationBriefDocument(preview, demo);

  return document
    ? buildPublicBriefSummary({
        document,
        slug: DEMONSTRATION_SLUG,
        validity: demonstrationValidity(),
      })
    : null;
}

/** The one card the donor library shows inside a preview. */
export function demonstrationBriefCard(
  preview: PreviewSubject,
  demo: Demonstration,
): PublishedBriefCard | null {
  const document = demonstrationBriefDocument(preview, demo);

  return document
    ? buildPublishedBriefCard({
        document,
        slug: DEMONSTRATION_SLUG,
        validity: demonstrationValidity(),
      })
    : null;
}

/** Organisation fields safe to show in every perspective. */
export function publicOrganization(org: Organizations) {
  return {
    ein: org.ein,
    entityType: org.entity_type,
    legalName: org.legal_name,
    primaryFocus: org.primary_focus,
    state: org.state_of_incorporation,
    website: org.website_url,
    yearFounded: org.year_founded,
  };
}

import { redirect } from "next/navigation";

import { getPathForRole } from "@/lib/auth";
import { getApprovedBriefDocument } from "@/lib/brief-versions";
import {
  buildPublishedBriefCard,
  type PublishedBriefCard,
} from "@/lib/donor-brief-view";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Applications,
  DonorBrief,
  Organizations,
} from "@/lib/supabase/types";
import { getViewerContext } from "@/lib/view-mode";

/**
 * The donor library. Each card is built from the approved version of the
 * Brief only (decisions F-4, F-6, F-7) and carries only the fields the card
 * displays (review item N24): see `PublishedBriefCard` in
 * lib/donor-brief-view.ts.
 */
export type { PublishedBriefCard };

export async function requireDonorBriefs() {
  const viewer = await getViewerContext();

  if (!viewer.userId) {
    redirect("/login");
  }

  if (!viewer.realRole) {
    redirect("/login");
  }

  if (
    viewer.realRole !== "donor" &&
    !(viewer.canPreview && viewer.currentViewMode === "donor")
  ) {
    redirect(getPathForRole(viewer.realRole));
  }

  const admin = createAdminClient();
  const { data: briefs } = await admin
    .from("donor_briefs")
    .select(
      "id, application_id, slug, published, published_at, approved_by, approved_version_id",
    )
    .eq("published", true)
    // B3: a brief reaches donors only after a second reviewer has approved it,
    // and F-7: donors read the version that was approved.
    .not("approved_by", "is", null)
    .not("approved_version_id", "is", null)
    .order("published_at", { ascending: false });
  const resolvedBriefs = (
    (briefs ?? []) as Array<
      Pick<
        DonorBrief,
        | "application_id"
        | "approved_by"
        | "approved_version_id"
        | "id"
        | "published"
        | "published_at"
        | "slug"
      >
    >
  ).filter((brief) => Boolean(brief.slug));

  const applicationIds = Array.from(
    new Set(resolvedBriefs.map((brief) => brief.application_id)),
  );

  const empty = {
    briefs: [] as PublishedBriefCard[],
    canPreview: viewer.canPreview,
    currentViewMode: viewer.currentViewMode,
    userEmail: viewer.userEmail,
  };

  if (applicationIds.length === 0) {
    return empty;
  }

  const { data: applications } = await admin
    .from("applications")
    .select("id, organization_id")
    .in("id", applicationIds);
  const applicationMap = new Map(
    (
      (applications ?? []) as Array<
        Pick<Applications, "id" | "organization_id">
      >
    ).map((application) => [application.id, application]),
  );

  // Founder decision: library_visible gates the DONOR LIBRARY only. It is not a
  // global public-visibility flag — the public brief page stays gated solely by
  // published + second-reviewer approval, so listing a ministry in the library
  // and publishing its brief remain distinct actions.
  const organizationIds = Array.from(
    new Set(
      Array.from(applicationMap.values()).map(
        (application) => application.organization_id,
      ),
    ),
  );
  const { data: organizations } = await admin
    .from("organizations")
    .select("id")
    .in("id", organizationIds)
    .eq("library_visible", true);
  const visibleOrganizations = new Set(
    ((organizations ?? []) as Array<Pick<Organizations, "id">>).map(
      (organization) => organization.id,
    ),
  );

  const cards = await Promise.all(
    resolvedBriefs.map(async (brief) => {
      const application = applicationMap.get(brief.application_id);

      if (
        !application ||
        !visibleOrganizations.has(application.organization_id) ||
        !brief.slug
      ) {
        return null;
      }

      const approved = await getApprovedBriefDocument(admin, brief);

      return approved
        ? buildPublishedBriefCard({
            document: approved.document,
            id: brief.id,
            slug: brief.slug,
          })
        : null;
    }),
  );

  return {
    ...empty,
    briefs: cards.filter((card): card is PublishedBriefCard => card !== null),
  };
}

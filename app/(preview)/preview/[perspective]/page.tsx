import { notFound } from "next/navigation";

import {
  DonorPreview,
  donorPreviewView,
} from "@/components/preview/donor-preview";
import {
  MinistryPreview,
  ministryPreviewView,
} from "@/components/preview/ministry-preview";
import {
  isPreviewPerspective,
  PerspectiveSwitcher,
} from "@/components/preview/perspective-switcher";
import {
  StaffPreview,
  staffPreviewView,
} from "@/components/preview/staff-preview";
import { loadPublicPreview } from "@/lib/public-preview";
import { DEMONSTRATION_SLUG } from "@/lib/preview-view-model";

// Read on every request, so switching the preview off takes effect at once.
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * /preview/ministry, /preview/staff and /preview/donor: the real portals,
 * rendered from the sanitized demonstration, with no sign-in. Nothing here
 * reads a real record or can write anything; see lib/public-preview.ts.
 */
export default async function PublicPreviewPage({
  params,
  searchParams,
}: {
  params: { perspective: string };
  searchParams?: { view?: string };
}) {
  if (!isPreviewPerspective(params.perspective)) {
    notFound();
  }

  const preview = await loadPublicPreview();
  if (!preview) {
    notFound();
  }

  const { demo, subject } = preview;
  const view = searchParams?.view;
  const donorBriefHref = `/preview/donor?view=brief&slug=${DEMONSTRATION_SLUG}`;

  return (
    <>
      <PerspectiveSwitcher
        active={params.perspective}
        organizationName={subject.organization.legal_name}
      />
      {params.perspective === "ministry" ? (
        <MinistryPreview
          base="/preview/ministry"
          demo={demo}
          preview={subject}
          view={ministryPreviewView(view)}
        />
      ) : params.perspective === "staff" ? (
        <StaffPreview
          base="/preview/staff"
          demo={demo}
          donorBriefHref={donorBriefHref}
          preview={subject}
          simulate
          view={staffPreviewView(view)}
        />
      ) : (
        <DonorPreview
          base="/preview/donor"
          demo={demo}
          preview={subject}
          view={donorPreviewView(view)}
        />
      )}
    </>
  );
}

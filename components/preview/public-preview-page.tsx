import {
  DonorPreview,
  donorPreviewView,
} from "@/components/preview/donor-preview";
import {
  MinistryPreview,
  ministryPreviewView,
} from "@/components/preview/ministry-preview";
import {
  PerspectiveSwitcher,
  type PreviewPerspective,
} from "@/components/preview/perspective-switcher";
import {
  StaffPreview,
  staffPreviewView,
} from "@/components/preview/staff-preview";
import type { PublicPreview } from "@/lib/public-preview";
import { DEMONSTRATION_SLUG } from "@/lib/preview-view-model";

/**
 * One perspective of the public preview. `root` is where the perspectives
 * live: /preview for the labelled demonstration, or the private review
 * address, so every link stays inside the view it started in.
 */
export function PublicPreviewPage({
  perspective,
  preview,
  root,
  view,
}: {
  perspective: PreviewPerspective;
  preview: PublicPreview;
  root: string;
  view: string | undefined;
}) {
  const { demo, review, subject } = preview;
  const base = `${root}/${perspective}`;
  const donorBriefHref = `${root}/donor?view=brief&slug=${DEMONSTRATION_SLUG}`;

  return (
    <div className={review ? "preview-review" : undefined}>
      <PerspectiveSwitcher
        active={perspective}
        organizationName={subject.organization.legal_name}
        review={review}
        root={root}
      />
      {perspective === "ministry" ? (
        <MinistryPreview
          base={base}
          demo={demo}
          preview={subject}
          review={review}
          view={ministryPreviewView(view)}
        />
      ) : perspective === "staff" ? (
        <StaffPreview
          base={base}
          demo={demo}
          donorBriefHref={donorBriefHref}
          preview={subject}
          review={review}
          simulate
          view={staffPreviewView(view)}
        />
      ) : (
        <DonorPreview
          base={base}
          demo={demo}
          preview={subject}
          review={review}
          view={donorPreviewView(view)}
        />
      )}
    </div>
  );
}

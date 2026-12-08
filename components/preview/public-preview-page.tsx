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
 * One perspective of the public preview, in one state. `root` is where the
 * states live: /preview, or the private review address, so every link stays
 * inside the view it started in. The Current Stage simulates nothing, so its
 * staff screens offer no simulated editing or approval.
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
  const { demo, review, stage, subject } = preview;
  const base = `${root}/${stage}/${perspective}`;
  const donorBriefHref = `${root}/${stage}/donor?view=brief&slug=${DEMONSTRATION_SLUG}`;

  return (
    <div className={review ? "preview-review" : undefined} data-stage={stage}>
      <PerspectiveSwitcher
        active={perspective}
        asOf={demo.current_stage?.as_of ?? null}
        organizationName={subject.organization.legal_name}
        review={review}
        root={root}
        stage={stage}
      />
      {perspective === "ministry" ? (
        <MinistryPreview
          base={base}
          demo={demo}
          preview={subject}
          review={review}
          stage={stage}
          view={ministryPreviewView(view)}
        />
      ) : perspective === "staff" ? (
        <StaffPreview
          base={base}
          demo={demo}
          donorBriefHref={donorBriefHref}
          preview={subject}
          review={review}
          simulate={stage === "demo"}
          stage={stage}
          view={staffPreviewView(view)}
        />
      ) : (
        <DonorPreview
          base={base}
          demo={demo}
          preview={subject}
          review={review}
          stage={stage}
          view={donorPreviewView(view)}
        />
      )}
    </div>
  );
}

import { notFound } from "next/navigation";

import {
  DonorPreview,
  donorPreviewView,
} from "@/components/preview/donor-preview";
import {
  MinistryPreview,
  ministryPreviewView,
} from "@/components/preview/ministry-preview";
import { PreviewBanner } from "@/components/preview/preview-banner";
import {
  StaffPreview,
  staffPreviewView,
} from "@/components/preview/staff-preview";
import { resolvePreviewToken } from "@/lib/preview-links";
import { previewLinkPath } from "@/lib/preview-links-shared";

// Every request re-checks the token: a revoked or expired link stops working
// at once, and nothing is cached.
export const dynamic = "force-dynamic";
export const revalidate = 0;

type PreviewPageProps = {
  params: { token: string };
  searchParams?: { view?: string };
};

/**
 * A Platform Preview: one ministry, one perspective, read-only, reached by an
 * administrator-generated token instead of a sign-in. It is a separate route,
 * so the real portal, staff and donor routes keep their authentication
 * unchanged. Everything rendered here is read on the server with the token's
 * scope; there is no session, so no server action can act for the viewer.
 */
export default async function PlatformPreviewPage({
  params,
  searchParams,
}: PreviewPageProps) {
  const preview = await resolvePreviewToken(params.token);

  if (!preview) {
    notFound();
  }

  const base = previewLinkPath(params.token);
  const demo = preview.demonstration;
  const view = searchParams?.view;

  return (
    <>
      <PreviewBanner
        demonstrationNotice={demo?.notice ?? null}
        expiresAt={preview.expiresAt}
        organizationName={preview.organization.legal_name}
        scope={preview.scope}
      />
      {preview.scope === "ministry" ? (
        <MinistryPreview
          base={base}
          demo={demo}
          preview={preview}
          view={ministryPreviewView(view)}
        />
      ) : preview.scope === "staff" ? (
        <StaffPreview
          base={base}
          demo={demo}
          preview={preview}
          view={staffPreviewView(view)}
        />
      ) : (
        <DonorPreview
          base={base}
          demo={demo}
          preview={preview}
          view={donorPreviewView(view)}
        />
      )}
    </>
  );
}

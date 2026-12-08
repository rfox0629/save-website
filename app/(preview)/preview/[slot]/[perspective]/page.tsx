import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { isPreviewPerspective } from "@/components/preview/perspective-switcher";
import { PublicPreviewPage } from "@/components/preview/public-preview-page";
import { isPreviewStage } from "@/lib/preview-demonstration";
import { loadPublicPreview } from "@/lib/public-preview";
import { previewPageTitle } from "@/lib/preview-routes";

// Read on every request, so switching the preview off takes effect at once.
export const dynamic = "force-dynamic";
export const revalidate = 0;

export function generateMetadata({
  params,
}: {
  params: { perspective: string; slot: string };
}): Metadata {
  // Absolute, so no layout's title template is added to it.
  return { title: { absolute: previewPageTitle(params.slot, params.perspective) } };
}

/**
 * /preview/current/<perspective> and /preview/demo/<perspective>: the real
 * portals, with no sign-in, in one of two states. The Current Stage is the
 * ministry's real, verified position; the demonstration completes the whole
 * process with illustrative results and says so. Nothing here reads a real
 * record or can write anything; see lib/public-preview.ts.
 */
export default async function PublicPreviewStagePerspective({
  params,
  searchParams,
}: {
  params: { perspective: string; slot: string };
  searchParams?: { view?: string };
}) {
  if (!isPreviewStage(params.slot) || !isPreviewPerspective(params.perspective)) {
    notFound();
  }

  const preview = await loadPublicPreview(undefined, params.slot);
  if (!preview) {
    notFound();
  }

  return (
    <PublicPreviewPage
      perspective={params.perspective}
      preview={preview}
      root="/preview"
      view={searchParams?.view}
    />
  );
}

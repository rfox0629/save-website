import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { isPreviewPerspective } from "@/components/preview/perspective-switcher";
import { PublicPreviewPage } from "@/components/preview/public-preview-page";
import { isPreviewStage } from "@/lib/preview-demonstration";
import { loadPublicPreview } from "@/lib/public-preview";

export const metadata: Metadata = {
  referrer: "no-referrer",
  title: "SAVE Standard",
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The founder's private review view: the same two states, shown as in real
 * use. It opens only with the review key whose hash the preview content holds,
 * and only while the preview is switched on; any other key is a plain 404.
 * Never indexed, cached or sent on as a referrer.
 */
export default async function PrivateReviewStagePerspective({
  params,
  searchParams,
}: {
  params: { key: string; perspective: string; slot: string };
  searchParams?: { view?: string };
}) {
  if (!isPreviewStage(params.slot) || !isPreviewPerspective(params.perspective)) {
    notFound();
  }

  const preview = await loadPublicPreview(params.key, params.slot);
  if (!preview) {
    notFound();
  }

  return (
    <PublicPreviewPage
      perspective={params.perspective}
      preview={preview}
      root={`/preview/review/${params.key}`}
      view={searchParams?.view}
    />
  );
}

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { isPreviewPerspective } from "@/components/preview/perspective-switcher";
import { isPreviewStage } from "@/lib/preview-demonstration";
import { previewViewQuery } from "@/lib/preview-routes";
import { loadPublicPreview } from "@/lib/public-preview";

export const metadata: Metadata = {
  referrer: "no-referrer",
  title: "SAVE Standard",
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The private review view's first addresses, /preview/review/<key>/<perspective>,
 * open the completed process they always showed, now at
 * /preview/review/<key>/demo/<perspective>. Only the right key redirects; any
 * other is a plain 404.
 */
export default async function PrivateReviewPerspectiveRedirect({
  params,
  searchParams,
}: {
  params: { key: string; slot: string };
  searchParams?: { slug?: string; view?: string };
}) {
  const stage = isPreviewStage(params.slot) ? params.slot : null;
  if (!stage && !isPreviewPerspective(params.slot)) {
    notFound();
  }

  if (!(await loadPublicPreview(params.key))) {
    notFound();
  }

  redirect(
    stage
      ? `/preview/review/${params.key}/${stage}/ministry`
      : `/preview/review/${params.key}/demo/${params.slot}${previewViewQuery(searchParams)}`,
  );
}

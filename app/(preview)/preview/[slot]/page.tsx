import { notFound, redirect } from "next/navigation";

import { isPreviewPerspective } from "@/components/preview/perspective-switcher";
import { isPreviewStage } from "@/lib/preview-demonstration";
import { previewViewQuery } from "@/lib/preview-routes";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * /preview/ministry, /preview/staff and /preview/donor, the preview's first
 * addresses, now open the completed demonstration they always showed, at
 * /preview/demo/<perspective>. /preview/current and /preview/demo open each
 * state on the Ministry Portal.
 */
export default function PublicPreviewPerspectiveRedirect({
  params,
  searchParams,
}: {
  params: { slot: string };
  searchParams?: { slug?: string; view?: string };
}) {
  if (isPreviewStage(params.slot)) {
    redirect(`/preview/${params.slot}/ministry`);
  }

  if (!isPreviewPerspective(params.slot)) {
    notFound();
  }

  redirect(`/preview/demo/${params.slot}${previewViewQuery(searchParams)}`);
}

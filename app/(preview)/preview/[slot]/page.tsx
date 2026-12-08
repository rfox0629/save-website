import { notFound } from "next/navigation";

import { isPreviewPerspective } from "@/components/preview/perspective-switcher";
import { PublicPreviewPage } from "@/components/preview/public-preview-page";
import { loadPublicPreview } from "@/lib/public-preview";

// Read on every request, so switching the preview off takes effect at once.
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * /preview/ministry, /preview/staff and /preview/donor: the real portals,
 * rendered from the sanitized demonstration, labelled as such, with no
 * sign-in. Nothing here reads a real record or can write anything; see
 * lib/public-preview.ts.
 */
export default async function PublicPreviewPerspective({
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

  return (
    <PublicPreviewPage
      perspective={params.perspective}
      preview={preview}
      root="/preview"
      view={searchParams?.view}
    />
  );
}

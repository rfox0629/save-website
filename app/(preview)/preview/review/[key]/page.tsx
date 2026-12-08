import { notFound, redirect } from "next/navigation";

import { loadPublicPreview } from "@/lib/public-preview";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/** The private review view opens on the Donor Portal of the completed process. */
export default async function PrivateReviewHome({
  params,
}: {
  params: { key: string };
}) {
  if (!(await loadPublicPreview(params.key))) {
    notFound();
  }
  redirect(`/preview/review/${params.key}/demo/donor`);
}

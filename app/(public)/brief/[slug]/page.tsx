import { notFound } from "next/navigation";

import { PrintButton } from "@/components/brief/print-button";
import { SaveBrief } from "@/components/brief/save-brief";
import { getPublishedBriefBySlug } from "@/lib/brief";

type PublicBriefPageProps = {
  params: {
    slug: string;
  };
};

/**
 * The public SAVE Brief: the approved version, exactly as the second reviewer
 * approved it (decisions F-4 and F-7).
 */
export default async function PublicBriefPage({
  params,
}: PublicBriefPageProps) {
  const data = await getPublishedBriefBySlug(params.slug);

  if (!data) {
    notFound();
  }

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-4 py-8 print:bg-white print:px-0 print:py-0">
      <div className="mx-auto mb-4 flex max-w-4xl justify-end print:hidden">
        <PrintButton label="Print brief" />
      </div>
      <SaveBrief document={data.document} />
    </main>
  );
}

import { Lora } from "next/font/google";
import { notFound } from "next/navigation";

import { PrintButton } from "@/components/brief/print-button";
import { SaveBrief } from "@/components/brief/save-brief";
import { getPublishedBriefBySlug } from "@/lib/brief";

const lora = Lora({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

type PublicDonorBriefPageProps = {
  params: {
    slug: string;
  };
};

/**
 * The SAVE Brief a donor opens from the library: the approved version's
 * snapshot, the same document the second reviewer approved (F-4, F-7).
 */
export default async function PublicDonorBriefPage({
  params,
}: PublicDonorBriefPageProps) {
  const data = await getPublishedBriefBySlug(params.slug);

  if (!data) {
    notFound();
  }

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-4 py-8 print:bg-white print:px-0 print:py-0">
      <div className="mx-auto mb-4 flex max-w-4xl justify-end print:hidden">
        <PrintButton label="Print brief" />
      </div>
      <SaveBrief document={data.document} titleClassName={lora.className} />
    </main>
  );
}

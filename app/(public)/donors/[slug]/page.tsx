import type { Metadata } from "next";
import { Lora } from "next/font/google";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { PrintButton } from "@/components/brief/print-button";
import { SaveBrief } from "@/components/brief/save-brief";
import { getFullBrief } from "@/lib/brief-access";
import { getBriefReader } from "@/lib/donors";

const lora = Lora({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = { title: "SAVE Brief" };

/**
 * The full SAVE Brief, for a registered donor or SAVE staff (decision M-12):
 * the approved version's snapshot, the same document the second reviewer
 * approved (F-4, F-7). Anyone else goes to the public summary.
 */
export default async function DonorBriefPage({
  params,
}: {
  params: { slug: string };
}) {
  const reader = await getBriefReader();

  if (!reader.canReadFull) {
    redirect(`/brief/${encodeURIComponent(params.slug)}`);
  }

  const brief = await getFullBrief(params.slug);

  if (!brief) {
    notFound();
  }

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-4 py-8 print:bg-white print:px-0 print:py-0">
      <div className="mx-auto mb-4 flex max-w-4xl items-center justify-between gap-3 print:hidden">
        {reader.seesLibrary ? (
          <Link
            className="text-sm font-semibold text-[#1A4480] hover:underline"
            href="/donors"
          >
            ← Assessed Ministries
          </Link>
        ) : (
          <span />
        )}
        <PrintButton label="Print brief" />
      </div>
      <SaveBrief
        document={brief.document}
        titleClassName={lora.className}
        validity={brief.validity}
      />
    </main>
  );
}

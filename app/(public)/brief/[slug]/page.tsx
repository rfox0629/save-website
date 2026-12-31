import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BriefSummary } from "@/components/brief/brief-summary";
import { getPublicBriefSummary } from "@/lib/brief-access";
import { getBriefReader } from "@/lib/donors";

export const metadata: Metadata = { title: "SAVE Brief: public summary" };

/**
 * The public summary of a published Brief, for anyone with the address
 * (decision M-12). The full Brief is at /donors/<slug>, for registered donors.
 */
export default async function PublicBriefPage({
  params,
}: {
  params: { slug: string };
}) {
  const [summary, reader] = await Promise.all([
    getPublicBriefSummary(params.slug),
    getBriefReader(),
  ]);

  if (!summary) {
    notFound();
  }

  const fullBrief = `/donors/${summary.slug}`;

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-4 py-8">
      <BriefSummary summary={summary}>
        {reader.canReadFull ? (
          <Link
            className="inline-flex rounded-full bg-[#1A4480] px-5 py-2.5 text-sm font-semibold text-white"
            href={fullBrief}
          >
            Read the full Brief
          </Link>
        ) : (
          <div className="space-y-4 text-sm leading-6 text-[#344054]">
            <p>The full Brief is for registered donors.</p>
            {reader.isSignedIn ? null : (
              <div className="flex flex-wrap gap-3">
                <Link
                  className="inline-flex rounded-full bg-[#1A4480] px-5 py-2.5 font-semibold text-white"
                  href={`/login?intent=donor&redirectTo=${encodeURIComponent(fullBrief)}`}
                >
                  Sign in to read it
                </Link>
                <Link
                  className="inline-flex rounded-full border border-[#1A4480] px-5 py-2.5 font-semibold text-[#1A4480]"
                  href="/donors/request-access"
                >
                  Request donor access
                </Link>
              </div>
            )}
          </div>
        )}
      </BriefSummary>
    </main>
  );
}

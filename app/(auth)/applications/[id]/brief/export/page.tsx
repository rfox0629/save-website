import { Lora } from "next/font/google";

import { AutoPrint } from "@/components/brief/auto-print";
import { SaveBriefV1 } from "@/components/brief/save-brief-v1";
import { getBriefExportData } from "@/lib/brief";
import { getReviewStatus } from "@/lib/brief-review";

const lora = Lora({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

type BriefExportPageProps = {
  params: Promise<{
    id: string;
  }>;
};

export default async function BriefExportPage(props: BriefExportPageProps) {
  const params = await props.params;
  const data = await getBriefExportData(params.id);
  // An export is a document that leaves SAVE. Until a second reviewer has
  // approved this version, every printed page says it is a draft.
  const isApproved = getReviewStatus(data.brief) === "approved";

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-4 py-8 print:min-h-0 print:bg-white print:px-0 print:py-0">
      <AutoPrint />
      <div className="mx-auto mb-4 max-w-4xl rounded-2xl border border-[#E3DCCF] bg-white px-5 py-4 text-sm text-[#4F6357] print:hidden">
        Print dialog opened automatically. Choose{" "}
        <span className="font-semibold">Save as PDF</span> to export this donor
        brief.
      </div>
      <div className="mx-auto mb-6 hidden max-w-4xl print:block">
        <div className="border-b border-[#E8E0D2] pb-4 text-center text-sm tracking-[0.18em] text-[#7088A5]">
          {isApproved
            ? "SAVE DONOR BRIEF"
            : "DRAFT · NOT APPROVED · SAVE DONOR BRIEF"}
        </div>
      </div>
      {isApproved ? null : (
        <div
          className="mx-auto mb-4 max-w-4xl rounded-2xl border border-[#E7B4B4] bg-[#FDF2F2] px-5 py-4 text-sm font-semibold text-[#9B2C2C] print:break-inside-avoid-page"
          role="status"
        >
          Draft. A second reviewer has not approved this brief, so it is not a
          SAVE assessment and must not be shared with donors.
        </div>
      )}
      {data.isStale ? (
        <div className="mx-auto mb-4 max-w-4xl rounded-2xl border border-amber-200 bg-[#FFF7E8] px-5 py-4 text-sm text-[#7A5A1F] print:break-inside-avoid-page">
          Note: This brief may not reflect the most recent updates.
        </div>
      ) : null}
      <SaveBriefV1
        application={data.application}
        brief={data.brief}
        externalChecks={data.externalChecks}
        org={data.org}
        titleClassName={lora.className}
        voiceAlignment={data.voiceAlignment}
      />
    </main>
  );
}

import { Lora } from "next/font/google";

import { AutoPrint } from "@/components/brief/auto-print";
import { SaveBrief } from "@/components/brief/save-brief";
import { getBriefExportData } from "@/lib/brief";
import { toBriefValidity } from "@/lib/validity";

const lora = Lora({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

type BriefExportPageProps = {
  params: {
    id: string;
  };
};

export default async function BriefExportPage({
  params,
}: BriefExportPageProps) {
  const data = await getBriefExportData(params.id);

  return (
    <main className="min-h-screen bg-[#F9F6F0] px-4 py-8 print:min-h-0 print:bg-white print:px-0 print:py-0">
      <AutoPrint />
      <div className="mx-auto mb-4 max-w-4xl rounded-2xl border border-[#E3DCCF] bg-white px-5 py-4 text-sm text-[#4F6357] print:hidden">
        Print dialog opened automatically. Choose{" "}
        <span className="font-semibold">Save as PDF</span> to export this donor
        brief.
      </div>
      {data.isApproved ? null : (
        <div
          className="mx-auto mb-4 max-w-4xl rounded-2xl border border-[#E7B4B4] bg-[#FDF2F2] px-5 py-4 text-sm font-semibold text-[#9B2C2C] print:break-inside-avoid-page"
          role="status"
        >
          Draft. A second reviewer has not approved this exact version, so it is
          not a SAVE assessment and must not be shared with donors.
        </div>
      )}
      {/* An export leaves SAVE: unless it is exactly the approved version,
          every printed page says it is a draft. */}
      <SaveBrief
        document={data.document}
        draft={!data.isApproved}
        titleClassName={lora.className}
        validity={toBriefValidity(data.validity)}
      />
    </main>
  );
}

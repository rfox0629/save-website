import { SaveBriefV1 } from "@/components/brief/save-brief-v1";
import { DonorHome } from "@/components/dashboard/donor-home";
import { DonorNav } from "@/components/donors/donor-nav";
import { NoDemonstration } from "@/components/preview/ministry-preview";
import type { Demonstration } from "@/lib/preview-demonstration";
import type { ResolvedPreview } from "@/lib/preview-links";
import {
  demonstrationApplication,
  demonstrationBrief,
  demonstrationBriefCard,
} from "@/lib/preview-view-model";

function DemonstrationNotice() {
  return (
    <div className="rounded-[24px] border border-[#7f1d1d]/25 bg-[#7f1d1d]/[0.06] px-5 py-4 text-sm leading-6 text-[#5c1414]">
      <p className="font-semibold">Demonstration only: this is not a SAVE assessment.</p>
      <p>
        No score, recommendation or Brief shown here has been approved or
        published. Real donors see a ministry only after an independent author
        and a different second reviewer approve its Brief, SAVE records a
        decision, and the founder authorises publication.
      </p>
    </div>
  );
}

export function DonorPreview({
  base,
  demo,
  preview,
  view,
}: {
  base: string;
  demo: Demonstration | null;
  preview: ResolvedPreview;
  view: "brief" | "library";
}) {
  const card = demo ? demonstrationBriefCard(preview, demo) : null;
  const brief = demo ? demonstrationBrief(preview, demo) : null;

  if (view === "brief" && brief) {
    return (
      <main className="min-h-screen px-4 py-8">
        <div className="mx-auto mb-4 max-w-4xl space-y-4">
          <DonorNav
            canPreview={false}
            currentViewMode="donor"
            email={null}
            previewHomeHref={base}
          />
          <DemonstrationNotice />
        </div>
        <SaveBriefV1
          application={demonstrationApplication(preview)}
          brief={brief}
          externalChecks={[]}
          org={preview.organization}
          titleClassName="font-[family-name:var(--font-auth-serif)]"
          voiceAlignment={null}
        />
      </main>
    );
  }

  return (
    <main className="min-h-screen px-4 py-8 md:px-6 md:py-10">
      <div className="mx-auto max-w-6xl space-y-8">
        <DonorNav
          canPreview={false}
          currentViewMode="donor"
          email={null}
          previewHomeHref={base}
        />
        <DemonstrationNotice />
        {card ? (
          <DonorHome briefHrefPrefix={`${base}?view=brief&slug=`} briefs={[card]} />
        ) : (
          <NoDemonstration />
        )}
      </div>
    </main>
  );
}

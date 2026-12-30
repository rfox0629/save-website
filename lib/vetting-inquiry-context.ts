import { hasEarlierRiskWording } from "@/lib/risk-disclosures";
import {
  buildInquirySections,
  type InquirySection,
  type OrganizationLike,
} from "@/lib/staff-inquiry";
import { buildRetiredAnswers } from "@/lib/staff-vetting";
import type { InquiryResponse, VettingResponse } from "@/lib/supabase/types";
import type { VettingSectionRow } from "@/lib/staff-vetting";

/**
 * What the ministry already told SAVE in its inquiry, for the Complete
 * Application to show rather than ask again (M-8). Everything here is the
 * ministry's own answer. A suggestion is only ever shown: it becomes an answer
 * when the ministry chooses to use it, and can be edited afterwards.
 */
export type InquiryContext = {
  boardSize: number | null;
  /** True when church partners fund the ministry, so partners are asked. */
  churchPartners: boolean;
  /** Answers to questions this form no longer asks, exactly as given. */
  earlierAnswers: VettingSectionRow[];
  /** An earlier No to ECFA membership, which does not say "never". */
  earlierEcfaNo: boolean;
  fundingRationale: string | null;
  keyMetric: string | null;
  /** Offered as the signatory's name; the account itself holds no name. */
  leadName: string | null;
  peopleReached: number | null;
  riskReconfirmation: boolean;
  sections: InquirySection[];
};

export const EMPTY_INQUIRY_CONTEXT: InquiryContext = {
  boardSize: null,
  churchPartners: false,
  earlierAnswers: [],
  earlierEcfaNo: false,
  fundingRationale: null,
  keyMetric: null,
  leadName: null,
  peopleReached: null,
  riskReconfirmation: false,
  sections: [],
};

export function buildInquiryContext({
  inquiry,
  organization,
  vetting,
}: {
  inquiry: InquiryResponse | null;
  organization: OrganizationLike | null;
  vetting: VettingResponse | null;
}): InquiryContext {
  const raw =
    vetting?.raw_data &&
    typeof vetting.raw_data === "object" &&
    !Array.isArray(vetting.raw_data)
      ? (vetting.raw_data as Record<string, unknown>)
      : {};

  return {
    boardSize: inquiry?.board_size ?? null,
    churchPartners:
      Boolean(inquiry?.funding_sources?.includes("Church partners")) ||
      Object.entries(raw).some(
        ([key, value]) => key.startsWith("partner_") && Boolean(value),
      ),
    earlierAnswers: buildRetiredAnswers(vetting),
    earlierEcfaNo: raw.ecfa_member === false && !raw.ecfa_status,
    fundingRationale: inquiry?.funding_rationale ?? null,
    keyMetric: inquiry?.key_metric ?? null,
    leadName: inquiry?.lead_name ?? null,
    peopleReached: inquiry?.annual_reach ?? null,
    riskReconfirmation: hasEarlierRiskWording(inquiry),
    sections:
      organization && inquiry
        ? buildInquirySections(organization, inquiry).filter(
            (section) => section.rows.length > 0,
          )
        : [],
  };
}

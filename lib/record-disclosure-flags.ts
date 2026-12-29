import "server-only";

import { buildDisclosureFlags } from "@/lib/risk-disclosures";
import { newFlagsOnly } from "@/lib/scoring/rerun";
import type { createAdminClient } from "@/lib/supabase/admin";

/**
 * Files the medium flags raised by the ministry's own Yes answers. Safe to run
 * again: a flag already on record, resolved or not, is never filed twice.
 */
export async function recordDisclosureFlags(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
) {
  const [inquiry, vetting, existing] = await Promise.all([
    admin
      .from("inquiry_responses")
      .select("legal_action, moral_failure, financial_investigation, raw_data")
      .eq("application_id", applicationId)
      .maybeSingle(),
    admin
      .from("vetting_responses")
      .select("raw_data")
      .eq("application_id", applicationId)
      .maybeSingle(),
    admin
      .from("risk_flags")
      .select("flag_code")
      .eq("application_id", applicationId),
  ]);
  const failed = inquiry.error ?? vetting.error ?? existing.error;

  if (failed) {
    throw new Error(failed.message);
  }

  const flags = newFlagsOnly(
    buildDisclosureFlags(inquiry.data, vetting.data?.raw_data),
    (existing.data ?? []).map((flag) => flag.flag_code),
  );

  if (flags.length === 0) {
    return;
  }

  const { error } = await admin
    .from("risk_flags")
    .insert(flags.map((flag) => ({ ...flag, application_id: applicationId })));

  if (error) {
    throw new Error(error.message);
  }
}

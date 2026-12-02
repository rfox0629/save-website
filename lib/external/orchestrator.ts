import "server-only";

import { checkCharityNavigator } from "@/lib/external/charityNavigator";
import { analyzeDocuments } from "@/lib/external/documentAnalysis";
import { checkIRS } from "@/lib/external/irs";
import { checkReputation } from "@/lib/external/reputationCheck";
import { checkWebsite } from "@/lib/external/websiteCheck";
import { scoreApplication } from "@/lib/scoring/persist";
import { PIPELINE_MOVABLE_STATUSES } from "@/lib/scoring/rerun";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Applications,
  Organizations,
  VettingResponse,
} from "@/lib/supabase/types";

type LoadedApplication = Applications & {
  organizations: Organizations | null;
  vetting_responses: VettingResponse | null;
};

export async function runFullVetting(applicationId: string) {
  const supabase = createAdminClient();
  const db = supabase;
  const { data: application } = await db
    .from("applications")
    .select("*, organizations(*), vetting_responses(*)")
    .eq("id", applicationId)
    .maybeSingle();

  const loadedApplication = application as LoadedApplication | null;

  if (!loadedApplication?.organizations) {
    throw new Error("Application organization could not be loaded.");
  }

  const org = loadedApplication.organizations;

  const checks: Promise<unknown>[] = [
    analyzeDocuments(applicationId),
    checkReputation(org.legal_name, org.ein ?? "", applicationId),
  ];

  if (org.ein) {
    checks.push(
      checkIRS(org.ein, applicationId),
      checkCharityNavigator(org.ein, applicationId),
    );
  }

  if (org.website_url) {
    checks.push(checkWebsite(org.website_url, applicationId));
  }

  const settledChecks = await Promise.allSettled(checks);

  settledChecks.forEach((result) => {
    if (result.status === "rejected") {
      console.error("External check failed", result.reason);
    }
  });
  // The external checks above have already written their own rows. If scoring
  // fails — most often because the ministry has not submitted vetting answers —
  // say so loudly. This runs inside waitUntil, where a bare rejection reaches
  // nobody and the reviewer is left watching "Running in the background…".
  const score = await scoreApplication(applicationId).catch(
    (error: unknown) => {
      console.error(
        `Scoring failed for application ${applicationId}. External checks were saved; no score was written.`,
        error,
      );
      throw error;
    },
  );

  const { data: hardStops } = await db
    .from("risk_flags")
    .select("id")
    .eq("application_id", applicationId)
    .eq("severity", "hard_stop");

  // Only an application still in evaluation may be moved by the pipeline. A
  // re-run after SAVE has decided must never quietly reopen the decision.
  await db
    .from("applications")
    .update({
      status:
        (hardStops?.length ?? 0) > 0 || score.is_hard_stop
          ? "hard_stop"
          : "under_review",
    })
    .eq("id", applicationId)
    .in("status", [...PIPELINE_MOVABLE_STATUSES]);

  return score;
}

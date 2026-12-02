import "server-only";

import { runScoringEngine } from "@/lib/scoring/engine";
import {
  newFlagsOnly,
  PIPELINE_MOVABLE_STATUSES,
} from "@/lib/scoring/rerun";
import { createAdminClient } from "@/lib/supabase/admin";

export async function scoreApplication(applicationId: string) {
  const score = await runScoringEngine(applicationId);
  const supabase = createAdminClient();
  const db = supabase;
  // Checks are appended on every run, so read the most recent IRS result. A
  // single-row read failed outright once a second run existed, which silently
  // dropped the revoked-status hard stop.
  const { data: irsChecks } = await db
    .from("external_checks")
    .select("status, summary")
    .eq("application_id", applicationId)
    .eq("source", "irs_teos")
    .order("checked_at", { ascending: false })
    .limit(1);
  const irsCheck = irsChecks?.[0] ?? null;

  if (irsCheck?.status === "fail") {
    score.is_hard_stop = true;
    score.hard_stop_reason =
      irsCheck.summary ??
      "IRS verification indicates revoked 501(c)(3) status.";
  }

  const { data: insertedScore, error: scoreError } = await db
    .from("scores")
    .insert({
      application_id: score.application_id,
      calculated_at: score.calculated_at,
      calculated_by: score.calculated_by,
      doctrine_score: score.doctrine_score,
      external_trust_score: score.external_trust_score,
      financial_score: score.financial_score,
      fruit_score: score.fruit_score,
      governance_score: score.governance_score,
      hard_stop_reason: score.hard_stop_reason,
      is_hard_stop: score.is_hard_stop,
      leadership_score: score.leadership_score,
      total_score: score.total_score,
    })
    .select("id")
    .single();

  if (scoreError || !insertedScore?.id) {
    throw new Error(scoreError?.message ?? "Unable to insert score row.");
  }

  if (score.components.length > 0) {
    const { error: componentsError } = await db.from("score_components").insert(
      score.components.map((component) => ({
        ...component,
        score_id: insertedScore.id,
      })),
    );

    if (componentsError) {
      throw new Error(componentsError.message);
    }
  }

  if (score.flags.length > 0) {
    const { data: existingFlags } = await db
      .from("risk_flags")
      .select("flag_code")
      .eq("application_id", applicationId);
    const freshFlags = newFlagsOnly(
      score.flags,
      (existingFlags ?? []).map((flag) => flag.flag_code),
    );

    if (freshFlags.length > 0) {
      const { error: flagsError } = await db.from("risk_flags").insert(
        freshFlags.map((flag) => ({
          ...flag,
          application_id: applicationId,
        })),
      );

      if (flagsError) {
        throw new Error(flagsError.message);
      }
    }
  }

  const { error: applicationError } = await db
    .from("applications")
    .update({
      status: score.is_hard_stop ? "hard_stop" : "under_review",
    })
    .eq("id", applicationId)
    .in("status", [...PIPELINE_MOVABLE_STATUSES]);

  if (applicationError) {
    throw new Error(applicationError.message);
  }

  return score;
}

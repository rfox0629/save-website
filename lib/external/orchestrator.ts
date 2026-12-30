import "server-only";

import {
  changeAssessment,
  toAssessmentChangeError,
} from "@/lib/assessment-change";
import type { ActorIdentity } from "@/lib/attribution";
import {
  sortChecks,
  withRecord,
  type BriefInputCheck,
} from "@/lib/brief-document-inputs";
import { checkWasNotRun } from "@/lib/donor-brief-view";
import { checkCharityNavigator } from "@/lib/external/charityNavigator";
import type { CheckRow } from "@/lib/external/check-row";
import {
  analyzeDocument,
  getDocumentAnalysis,
} from "@/lib/external/documentAnalysis";
import { checkIRS } from "@/lib/external/irs";
import { searchEcfa, searchNews } from "@/lib/external/reputationCheck";
import { checkWebsite } from "@/lib/external/websiteCheck";
import { buildDisclosureFlags } from "@/lib/risk-disclosures";
import { runScoringEngine } from "@/lib/scoring/engine";
import { newFlagsOnly, PIPELINE_MOVABLE_STATUSES } from "@/lib/scoring/rerun";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/types";

/**
 * How long the run's AI checks (document analysis and the reputation
 * searches) may take in all.
 *
 * The run route stops after 60 seconds, and scoring waits for every check to
 * settle. Ending the AI checks here leaves time to score the application and
 * record the run. A check that runs out of time records nothing new and keeps
 * the evidence an earlier run saved; staff can run the pipeline again.
 */
export const RUN_AI_CHECKS_DEADLINE_MS = 40_000;

/** One external source, looked up at the same time as the others. */
type Lookup = {
  /** Named in the history when the lookup fails. */
  label: string;
  /** The earlier automated results its new ones stand in for. */
  replaces: (check: { documentId: unknown; source: string }) => boolean;
  rows: Promise<CheckRow[]>;
};

type RecordedCheck = CheckRow & { checked_at: string; id: string };

function rawField(raw: Json | undefined, key: string) {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw[key]
    : undefined;
}

/** The new result, as the Brief's inputs will list it. */
function toInputCheck(row: RecordedCheck): BriefInputCheck {
  const marker = rawField(row.raw_result, "status");

  return {
    checked_at: row.checked_at,
    id: row.id,
    raw_status: typeof marker === "string" ? marker : null,
    recorded_by_reviewer: false,
    source: row.source,
    status: row.status,
  };
}

/** What the score and the flags are worked out from, besides the checks. */
async function readEvidence(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
) {
  const { data, error } = await admin
    .from("applications")
    .select(
      "external_checks(id, raw_result, summary), inquiry_responses(*), risk_flags(flag_code, severity), vetting_responses(*)",
    )
    .eq("id", applicationId)
    .single();

  if (error) {
    throw toAssessmentChangeError(error);
  }

  const {
    external_checks: checks,
    inquiry_responses: inquiry,
    risk_flags: flags,
    vetting_responses: vetting,
  } = data;

  if (!inquiry || !vetting) {
    throw new Error(
      "The ministry has not submitted its application yet, so there is nothing to score.",
    );
  }

  return { checks, flags, inquiry, vetting };
}

/**
 * SAVE's evaluation: every external check, then the score.
 *
 * The lookups take most of the time and write nothing. Their results, the
 * score, the flags, the application's stage and the withdrawal of an approval
 * that no longer describes the record are then saved together. If any part
 * fails, nothing is saved: the earlier evaluation, and any approval of it,
 * stands.
 */
export async function runFullVetting(
  applicationId: string,
  /** The staff member who started it; null when the submission did. */
  actor: ActorIdentity | null,
) {
  const admin = createAdminClient();
  const { data: application } = await admin
    .from("applications")
    .select(
      "documents(id, document_type, file_name, storage_path), organizations(ein, legal_name, website_url)",
    )
    .eq("id", applicationId)
    .maybeSingle();
  const org = application?.organizations;

  if (!org) {
    throw new Error("Application organization could not be loaded.");
  }

  const ai = { signal: AbortSignal.timeout(RUN_AI_CHECKS_DEADLINE_MS) };
  const bySource = (source: string, rows: Promise<CheckRow[]>): Lookup => ({
    label: source,
    replaces: (check) => check.source === source,
    rows,
  });
  const lookups: Lookup[] = [
    ...application.documents.flatMap((document): Lookup[] => {
      const analysis = getDocumentAnalysis(document.document_type);

      return analysis
        ? [
            {
              label: `${analysis.source}: ${document.file_name}`,
              replaces: (check) =>
                check.source === analysis.source &&
                check.documentId === document.id,
              rows: analyzeDocument(document, analysis, ai),
            },
          ]
        : [];
    }),
    bySource("news_search", searchNews(org.legal_name, org.ein ?? "", ai)),
    bySource("ecfa_search", searchEcfa(org.legal_name, ai)),
    ...(org.ein
      ? [
          {
            label: "irs_teos",
            replaces: ({ source }: { source: string }) =>
              source === "irs_teos" || source.startsWith("form_990"),
            rows: checkIRS(org.ein),
          },
          bySource("charity_navigator", checkCharityNavigator(org.ein)),
        ]
      : []),
    ...(org.website_url
      ? [bySource("website", checkWebsite(org.website_url))]
      : []),
  ];
  const settled = await Promise.allSettled(lookups.map(({ rows }) => rows));
  const checkedAt = new Date().toISOString();
  const incomplete: string[] = [];
  const completed = settled.flatMap((result, index) => {
    const { label, replaces } = lookups[index];

    if (result.status === "rejected") {
      console.error(`External check failed: ${label}`, result.reason);
      incomplete.push(label);
      return [];
    }

    return [
      {
        replaces,
        rows: result.value.map(
          (row): RecordedCheck => ({
            ...row,
            checked_at: checkedAt,
            id: crypto.randomUUID(),
          }),
        ),
      },
    ];
  });

  return changeAssessment(admin, applicationId, async (inputs) => {
    const evidence = await readEvidence(admin, applicationId);
    const stored = new Map(evidence.checks.map((check) => [check.id, check]));
    const replaced = new Set<string>();
    const added: RecordedCheck[] = [];

    for (const { replaces, rows } of completed) {
      const earlier = inputs.checks.filter((check) =>
        replaces({
          documentId: rawField(stored.get(check.id)?.raw_result, "document_id"),
          source: check.source,
        }),
      );

      // "Not connected" or "the lookup failed" says nothing about the
      // ministry, so it never takes the place of a result someone has.
      if (
        rows.every((row) => checkWasNotRun(toInputCheck(row))) &&
        earlier.some((check) => !checkWasNotRun(check))
      ) {
        continue;
      }

      added.push(...rows);

      for (const check of earlier) {
        // What a reviewer recorded stays on record beside the new result.
        if (!check.recorded_by_reviewer) {
          replaced.add(check.id);
        }
      }
    }

    const summaries = new Map(
      [...evidence.checks, ...added].map(({ id, summary }) => [id, summary]),
    );
    const checks = sortChecks([
      ...inputs.checks.filter(({ id }) => !replaced.has(id)),
      ...added.map(toInputCheck),
    ]);
    const {
      components,
      flags: engineFlags,
      ...score
    } = runScoringEngine({
      checks: checks.map((check) => ({
        ...check,
        summary: summaries.get(check.id),
      })),
      inquiry: evidence.inquiry,
      vetting: evidence.vetting,
    });
    const flags = newFlagsOnly(
      [
        ...engineFlags,
        // The ministry's own Yes answers (M-4) become flags for staff to
        // follow up. They never change the score.
        ...buildDisclosureFlags(evidence.inquiry, evidence.vetting.raw_data),
      ],
      evidence.flags.map((flag) => flag.flag_code),
    );
    const { application_status: status, open_flags, scores } = inputs.record;
    const isHardStop =
      score.is_hard_stop ||
      [...evidence.flags, ...flags].some(
        ({ severity }) => severity === "hard_stop",
      );

    return {
      call: (plan) =>
        admin.rpc("assessment_record_evaluation", {
          p_actor: actor,
          p_application_id: applicationId,
          p_plan: plan,
          p_results: {
            checks: added,
            components,
            flags,
            incomplete,
            replaces: Array.from(replaced),
            score: {
              ...score,
              calculated_at: new Date().toISOString(),
              id: crypto.randomUUID(),
            },
          },
        }),
      inputs: {
        ...withRecord(inputs, {
          // Only an application still in evaluation is moved. A run after
          // SAVE has decided never quietly reopens the decision.
          application_status: PIPELINE_MOVABLE_STATUSES.some(
            (movable) => movable === status,
          )
            ? isHardStop
              ? "hard_stop"
              : "under_review"
            : status,
          open_flags: open_flags + flags.length,
          scores: scores + 1,
        }),
        checks,
      },
    };
  });
}

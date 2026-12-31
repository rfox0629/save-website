import "server-only";

import {
  parseDonorBriefDocument,
  type DonorBriefDocument,
} from "@/lib/donor-brief-view";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { BriefApprovalEvent, BriefVersion } from "@/lib/supabase/types";

/**
 * Brief versions and approval history (founder decision F-7).
 *
 * Every donor-facing version of a Brief is kept as a read-only snapshot of
 * exactly what donors would read, with its sha256. An approval names one
 * version; donors read that version and nothing else. Approvals, send-backs,
 * withdrawals and publication are recorded as events. The database writes
 * both, together with the change that causes them (lib/assessment-change.ts),
 * and refuses any later change to either, so the history cannot be rewritten.
 */

type AdminClient = ReturnType<typeof createAdminClient>;

export type BriefHistoryEntry = {
  at: string;
  by: string;
  event: BriefApprovalEvent["event"] | "saved";
  reason: string | null;
  version: number | null;
};

export type BriefHistory = {
  entries: BriefHistoryEntry[];
  versions: Array<{
    createdAt: string;
    document: DonorBriefDocument | null;
    hash: string;
    id: string;
    version: number;
  }>;
};

/** Staff only: every version and every approval event, newest first. */
export async function getBriefHistory(
  admin: AdminClient,
  briefId: string,
): Promise<BriefHistory> {
  const [{ data: versions }, { data: events }] = await Promise.all([
    admin
      .from("brief_versions")
      .select("*")
      .eq("brief_id", briefId)
      .order("version", { ascending: false }),
    admin
      .from("brief_approval_events")
      .select("*")
      .eq("brief_id", briefId)
      .order("created_at", { ascending: false }),
  ]);
  const versionRows = (versions ?? []) as BriefVersion[];
  const numberById = new Map(versionRows.map((row) => [row.id, row.version]));
  const entries: BriefHistoryEntry[] = [
    ...((events ?? []) as BriefApprovalEvent[]).map((event) => ({
      at: event.created_at,
      by: event.actor_id
        ? (event.actor_name ?? event.actor_email ?? "A SAVE reviewer")
        : "System",
      event: event.event,
      reason: event.reason,
      version: event.version_id
        ? (numberById.get(event.version_id) ?? null)
        : null,
    })),
    ...versionRows.map((row) => ({
      at: row.created_at,
      by: row.created_by
        ? (row.created_actor_name ??
          row.created_actor_email ??
          "A SAVE reviewer")
        : "System",
      event: "saved" as const,
      reason: row.reason,
      version: row.version,
    })),
  ].sort((left, right) => Date.parse(right.at) - Date.parse(left.at));

  return {
    entries,
    versions: versionRows.map((row) => ({
      createdAt: row.created_at,
      document: parseDonorBriefDocument(row.content),
      hash: row.content_hash,
      id: row.id,
      version: row.version,
    })),
  };
}

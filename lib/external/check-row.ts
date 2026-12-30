import type { Json } from "@/lib/supabase/types";

/**
 * What an external lookup found, before anything is saved. A lookup never
 * writes: the evaluation run records every result, the score and the flags
 * together (lib/external/orchestrator.ts), and a lookup that fails leaves the
 * earlier result in place.
 */
export type CheckRow = {
  raw_result: Json;
  score_impact: number | null;
  source: string;
  status: "fail" | "flag" | "not_applicable" | "pass";
  summary: string;
};

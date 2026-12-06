import { z } from "zod";

import type { InquiryFormValues } from "@/lib/inquiry";

/**
 * Demonstration-only content for one ministry's Platform Preview.
 *
 * It lives in `preview_demonstrations`, never in the assessment tables, so a
 * demonstration score, finding, Brief or approval cannot reach the real
 * workflow, the donor library or a public page. Every surface that renders it
 * labels it as demonstration-only.
 *
 * Each gathered fact carries its state, so the preview can tell a verified
 * fact from a recorded activity, a pending answer, and a simulated judgment.
 */
const text = z.string().trim().min(1);

const factState = z.enum(["verified", "activity", "pending", "simulated"]);

const stepState = z.enum([
  "done",
  "current",
  "pending",
  "needs_founder",
  "needs_independent",
  "simulated",
]);

const step = z.object({
  note: z.string().optional(),
  state: stepState,
  step: text,
});

export const demonstrationSchema = z.object({
  approval: z.array(step).default([]),
  brief: z
    .object({
      cautions: z.array(text).default([]),
      commendations: z.array(text).default([]),
      headline: text,
      ministry_description: text,
      recommendation_level: z.enum([
        "Strongly Recommended",
        "Recommended",
        "Recommended with Conditions",
        "Not Recommended",
      ]),
    })
    .nullable()
    .default(null),
  documents: z
    .array(
      z.object({
        name: text,
        note: z.string().optional(),
        slot: z.string().nullable().default(null),
        status: z.enum(["uploaded", "on_file", "missing"]),
      }),
    )
    .default([]),
  facts: z
    .array(
      z.object({
        label: text,
        source: z.string().default(""),
        state: factState,
        value: text,
      }),
    )
    .default([]),
  findings: z.array(z.object({ body: text, title: text })).default([]),
  inquiry: z.record(z.string(), z.unknown()).default({}),
  next_steps: z.array(text).default([]),
  notice: text,
  pending: z.array(z.object({ item: text, owner: text })).default([]),
  progress: z.array(step).default([]),
  reviewer_notes: z
    .array(z.object({ body: text, section: text, source: z.string().default("") }))
    .default([]),
  risk_flags: z
    .array(
      z.object({
        detail: text,
        severity: z.enum(["low", "medium", "high", "hard_stop"]),
        title: text,
      }),
    )
    .default([]),
  score: z
    .object({
      doctrine_score: z.number().min(0).max(15),
      external_trust_score: z.number().min(0).max(10),
      financial_score: z.number().min(0).max(20),
      fruit_score: z.number().min(0).max(20),
      governance_score: z.number().min(0).max(15),
      leadership_score: z.number().min(0).max(20),
      total_score: z.number().min(0).max(100),
    })
    .nullable()
    .default(null),
});

export type Demonstration = Omit<
  z.infer<typeof demonstrationSchema>,
  "inquiry"
> & {
  inquiry: Partial<InquiryFormValues>;
};

export type DemonstrationFactState = z.infer<typeof factState>;

/** Returns null for content that does not match, rather than rendering it. */
export function parseDemonstration(content: unknown): Demonstration | null {
  const parsed = demonstrationSchema.safeParse(content);
  if (!parsed.success) {
    return null;
  }

  return parsed.data as Demonstration;
}

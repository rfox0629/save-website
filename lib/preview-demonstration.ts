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

/** Public, registry-level facts about the ministry: never contact or financial detail. */
const organization = z.object({
  countries: z.array(text).default([]),
  dba_name: z.string().nullable().default(null),
  ein: z.string().nullable().default(null),
  entity_type: z.string().nullable().default(null),
  geographic_scope: z.array(text).default([]),
  legal_name: text,
  primary_focus: z.array(text).default([]),
  state_of_incorporation: z.string().nullable().default(null),
  website_url: z.string().nullable().default(null),
  year_founded: z.number().int().nullable().default(null),
});

export const demonstrationSchema = z.object({
  /** The Complete Application, section by section, as the demonstration shows it. */
  application_sections: z
    .array(
      z.object({
        state: z.enum(["answered", "pending", "simulated"]),
        summary: z.string().default(""),
        title: text,
      }),
    )
    .default([]),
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
  /** A demonstration formal decision; never a recorded SAVE decision. */
  decision: z
    .object({ notes: text, outcome: text })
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
  /** What a donor might do next, as the donor preview shows it. */
  donor_recommendations: z.array(text).default([]),
  findings: z
    .array(
      z.object({
        body: text,
        /** A strength, a finding, or a roadmap recommendation for the ministry. */
        kind: z.enum(["strength", "finding", "recommendation"]).default("finding"),
        title: text,
      }),
    )
    .default([]),
  inquiry: z.record(z.string(), z.unknown()).default({}),
  next_steps: z.array(text).default([]),
  notice: text,
  /** Only the public preview carries this: it never reads the real organization. */
  organization: organization.nullable().default(null),
  pending: z.array(z.object({ item: text, owner: text })).default([]),
  progress: z.array(step).default([]),
  /** Other applications in the staff queue: fictional, and labelled so. */
  queue: z
    .array(
      z.object({
        fictional: z.boolean().default(true),
        name: text,
        stage: text,
        updated: z.string().default(""),
      }),
    )
    .default([]),
  /** Where the ministry really stands, in words, beside the demonstration. */
  real_status: z.string().nullable().default(null),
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

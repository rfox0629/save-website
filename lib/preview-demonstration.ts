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

const documentItem = z.object({
  name: text,
  note: z.string().optional(),
  slot: z.string().nullable().default(null),
  status: z.enum(["uploaded", "on_file", "missing"]),
});

const factItem = z.object({
  label: text,
  source: z.string().default(""),
  state: factState,
  value: text,
});

const pendingItem = z.object({ item: text, owner: text });

/** A step or fact of the Current Stage: anything but simulated. */
const realStep = step.extend({ state: stepState.exclude(["simulated"]) });
const realFactItem = factItem.extend({ state: factState.exclude(["simulated"]) });

/**
 * Where the ministry really stands, as verified on `as_of`. Nothing in it is
 * simulated: it has no score, finding, risk flag, Brief, approval or decision,
 * because the real assessment has produced none, and a simulated step or fact
 * does not parse.
 */
const currentStage = z.object({
  approval: z.array(realStep).default([]),
  /** The date the snapshot was verified, as YYYY-MM-DD. */
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  documents: z.array(documentItem).default([]),
  facts: z.array(realFactItem).default([]),
  inquiry: z.record(z.string(), z.unknown()).default({}),
  next_steps: z.array(text).default([]),
  pending: z.array(pendingItem).default([]),
  progress: z.array(realStep).default([]),
  /** In words, e.g. "Inquiry started, not yet submitted". */
  status: text,
  summary: text,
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
  /**
   * The public preview's Current Stage: the real position, never simulated.
   * Content that does not match leaves it out (the stage does not open)
   * rather than taking the demonstration down with it.
   */
  current_stage: currentStage.nullable().default(null).catch(null),
  documents: z.array(documentItem).default([]),
  facts: z.array(factItem).default([]),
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
  pending: z.array(pendingItem).default([]),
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
  /** SHA-256 of the private review key; the key itself is never stored. */
  review_key_hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable()
    .default(null),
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

export type CurrentStage = z.infer<typeof currentStage>;

/** The two states the public preview offers. */
export type PreviewStage = "current" | "demo";

export function isPreviewStage(value: string): value is PreviewStage {
  return value === "current" || value === "demo";
}

/** Returns null for content that does not match, rather than rendering it. */
export function parseDemonstration(content: unknown): Demonstration | null {
  const parsed = demonstrationSchema.safeParse(content);
  if (!parsed.success) {
    return null;
  }

  return parsed.data as Demonstration;
}

const DEMO_PREFIX = /^DEMONSTRATION(?: ONLY)?[:,.]?\s*(?:not a SAVE assessment\.\s*)?/i;

/**
 * The private review view of a demonstration: the same content, shown as the
 * product shows a completed assessment, without the demonstration labels the
 * public view carries. Used only behind the private review key; nothing is
 * stored in this form.
 */
export function asReviewView(demo: Demonstration): Demonstration {
  return {
    ...demo,
    application_sections: demo.application_sections.map((section) => ({
      ...section,
      state: section.state === "simulated" ? "answered" : section.state,
      summary: section.state === "simulated" ? "" : section.summary,
    })),
    approval: demo.approval.map((step) => ({ ...step, note: undefined, state: "done" })),
    brief: demo.brief
      ? {
          ...demo.brief,
          headline: demo.brief.headline.replace(DEMO_PREFIX, ""),
          ministry_description: demo.brief.ministry_description.replace(DEMO_PREFIX, ""),
        }
      : null,
    decision: demo.decision
      ? {
          notes: "Recorded after second-reviewer approval of the SAVE Brief.",
          outcome: demo.decision.outcome.replace(/\s*\(demonstration\)/i, ""),
        }
      : null,
    progress: demo.progress.map((step) => ({ ...step, note: undefined, state: "done" })),
    queue: demo.queue.map((row) => ({
      ...row,
      fictional: false,
      updated: row.updated === "Fictional" ? "" : row.updated,
    })),
    real_status: "Published to donors",
  };
}

/**
 * The Current Stage view: the ministry's real, verified position, in the shape
 * the screens render. Nothing simulated carries over: no score, finding, risk
 * flag, reviewer note, Brief, approval or decision, and no fictional queue
 * rows. Null when the content has no Current Stage.
 */
export function asCurrentStage(demo: Demonstration): Demonstration | null {
  const current = demo.current_stage;
  if (!current) {
    return null;
  }

  return {
    ...demo,
    application_sections: [],
    approval: current.approval,
    brief: null,
    decision: null,
    documents: current.documents,
    donor_recommendations: [],
    facts: current.facts,
    findings: [],
    inquiry: current.inquiry as Partial<InquiryFormValues>,
    next_steps: current.next_steps,
    notice: current.summary,
    pending: current.pending,
    progress: current.progress,
    queue: [],
    real_status: current.status,
    reviewer_notes: [],
    risk_flags: [],
    score: null,
  };
}

/** "2026-12-08" as "8 December 2026", without depending on the server's zone. */
export function formatAsOf(isoDate: string) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  return `${day} ${months[(month ?? 1) - 1]} ${year}`;
}

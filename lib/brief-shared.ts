import type { BriefWording } from "@/lib/brief-document-inputs";
import type { Organizations } from "@/lib/supabase/types";

export const RECOMMENDATION_LEVELS = [
  "Strongly Recommended",
  "Recommended",
  "Recommended with Conditions",
  "Not Recommended",
] as const;

export type RecommendationLevel = (typeof RECOMMENDATION_LEVELS)[number];

export type BriefFormData = {
  cautions: string[];
  commendations: string[];
  headline: string;
  include_voice_alignment: boolean;
  ministry_description: string;
  /** Why this level: required when it departs from the score (decision M-2). */
  rationale: string;
  /** Null until the author chooses one: a level is never pre-selected. */
  recommendation_level: RecommendationLevel | null;
  /** The author's Voice Alignment statement for donors (decision F-4). */
  voice_alignment_statement: string;
};

export function getOrganizationLocation(
  org: Pick<Organizations, "countries" | "state_of_incorporation">,
) {
  if (org.countries.length > 0) {
    return org.countries.join(", ");
  }

  if (org.state_of_incorporation) {
    return org.state_of_incorporation;
  }

  return "Location not provided";
}

export function getBriefRationale(
  level: RecommendationLevel | string | null,
  cautions: string[],
) {
  switch (level) {
    case "Strongly Recommended":
      return "This ministry presents strong mission alignment, credible leadership, and a donor-ready level of organizational diligence. We believe it can be recommended with confidence based on the information reviewed.";
    case "Recommended":
      return "This ministry demonstrates meaningful alignment and a solid overall diligence profile. We believe it is a reasonable giving opportunity with normal donor discretion.";
    case "Recommended with Conditions":
      // A caution is written as a full sentence, so it is referred to, never
      // spliced into this one.
      return cautions.length > 0
        ? "This ministry may be support-worthy, but donors should weigh the considerations noted in this Brief before giving. Additional monitoring or clarification is advisable."
        : "This ministry may be support-worthy, but donors should weigh a few important considerations before giving. Additional monitoring or clarification is advisable.";
    case "Not Recommended":
      return "Based on the diligence completed, we are not comfortable recommending this ministry for donor support at this time. Material concerns remain unresolved or outside our acceptable risk threshold.";
    default:
      return "SAVE completed a structured diligence review to help donors understand the ministry, its strengths, and any areas that may warrant added discernment.";
  }
}

export function getRecommendationBadgeClass(level: string | null) {
  if (level === "Strongly Recommended") {
    return "border-blue-500/30 bg-blue-500/12 text-blue-200";
  }

  if (level === "Recommended") {
    return "border-sky-500/30 bg-sky-500/12 text-sky-200";
  }

  if (level === "Recommended with Conditions") {
    return "border-amber-500/30 bg-amber-500/12 text-amber-200";
  }

  if (level === "Not Recommended") {
    return "border-rose-500/30 bg-rose-500/12 text-rose-200";
  }

  return "border-slate-400/20 bg-slate-400/10 text-slate-200";
}

export function toBriefFormData(brief: BriefWording | null): BriefFormData {
  return {
    // Every stored entry is loaded. A fixed slice here silently discarded
    // material findings on open and persisted the loss on the next save, so a
    // reviewer could turn three real concerns into two without being told.
    cautions:
      brief?.cautions && brief.cautions.length > 0
        ? [...brief.cautions]
        : ["", ""],
    commendations:
      brief?.commendations && brief.commendations.length > 0
        ? [...brief.commendations]
        : ["", "", ""],
    headline: brief?.headline ?? "",
    include_voice_alignment: brief?.include_voice_alignment ?? false,
    ministry_description: brief?.ministry_description ?? "",
    rationale: brief?.rationale ?? "",
    recommendation_level:
      (brief?.recommendation_level as RecommendationLevel | null) ?? null,
    voice_alignment_statement: brief?.voice_alignment_statement ?? "",
  };
}

/** The wording as it is saved: blank entries dropped, blank texts empty. */
export function toBriefWording(form: BriefWording): BriefWording {
  const entries = (items: string[] | null) =>
    (items ?? []).filter((item) => item.trim());

  return {
    cautions: entries(form.cautions),
    commendations: entries(form.commendations),
    headline: form.headline,
    include_voice_alignment: form.include_voice_alignment,
    ministry_description: form.ministry_description,
    rationale: form.rationale?.trim() || null,
    recommendation_level: form.recommendation_level,
    voice_alignment_statement: form.voice_alignment_statement?.trim() || null,
  };
}

export type BriefField = keyof BriefWording;

/** Every field of the wording is material: donors read all of it. */
export const BRIEF_FIELD_LABEL: Record<BriefField, string> = {
  headline: "headline",
  ministry_description: "ministry description",
  commendations: "commendations",
  cautions: "cautions",
  recommendation_level: "recommendation level",
  rationale: "recommendation rationale",
  include_voice_alignment: "voice alignment inclusion",
  voice_alignment_statement: "voice alignment statement",
};

const EMPTY_WORDING: BriefWording = {
  cautions: null,
  commendations: null,
  headline: null,
  include_voice_alignment: false,
  ministry_description: null,
  rationale: null,
  recommendation_level: null,
  voice_alignment_statement: null,
};

/** The fields two wordings differ in. An empty field and no field are the same. */
export function getBriefChanges(
  before: BriefWording | null,
  after: BriefWording,
): BriefField[] {
  const value = (wording: BriefWording, field: BriefField) =>
    JSON.stringify(wording[field] || null);
  const left = toBriefWording(before ?? EMPTY_WORDING);
  const right = toBriefWording(after);

  return (Object.keys(BRIEF_FIELD_LABEL) as BriefField[]).filter(
    (field) => value(left, field) !== value(right, field),
  );
}

/**
 * A colleague saved the Brief while this person was editing it. What only the
 * colleague changed is taken over. Where both changed a field, this person's
 * text is kept and the field is named, so that they choose knowingly.
 */
export function mergeBriefWording(input: {
  /** What this person started from. */
  base: BriefWording | null;
  mine: BriefWording;
  saved: BriefWording;
}) {
  const mine = new Set(getBriefChanges(input.base, input.mine));
  const differs = new Set(getBriefChanges(input.saved, input.mine));
  const theirs = getBriefChanges(input.base, input.saved).filter((field) =>
    differs.has(field),
  );
  const adopted = theirs.filter((field) => !mine.has(field));

  return {
    adopted,
    conflicts: theirs.filter((field) => mine.has(field)),
    wording: adopted.reduce<BriefWording>(
      (wording, field) => ({ ...wording, [field]: input.saved[field] }),
      input.mine,
    ),
  };
}

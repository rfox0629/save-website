import { buildBriefDiligence } from "@/lib/brief-diligence";
import { getOrganizationLocation } from "@/lib/brief-shared";
import {
  buildDonorBriefDocument,
  type BriefCheck,
  type BriefDocumentContext,
  type DonorBriefDocument,
} from "@/lib/donor-brief-view";

/**
 * Everything a SAVE Brief is made of, as the database returns it in one
 * snapshot (`brief_document_inputs`), and the document it makes.
 *
 * A change to an assessment is planned here and checked there: the server
 * applies the change to these inputs, builds the document donors would read,
 * and sends both. The database makes the change, reads its own inputs again,
 * and refuses the whole thing unless they are the same.
 *
 * Pure: shared by the server and its tests.
 */

/** The author's words: exactly the fields a save may change. */
export type BriefWording = {
  cautions: string[] | null;
  commendations: string[] | null;
  headline: string | null;
  include_voice_alignment: boolean;
  ministry_description: string | null;
  rationale: string | null;
  recommendation_level: string | null;
  voice_alignment_statement: string | null;
};

export type BriefInputCheck = BriefCheck & { id: string };

/** What SAVE's record holds, in counts: no record content is in here. */
export type BriefRecord = {
  application_status: string;
  complete_application_received: boolean;
  documents: number;
  inquiry_approved: boolean;
  notes: number;
  open_flags: number;
  scores: number;
  unreviewed_documents: number;
};

export type BriefDocumentInputs = {
  /** Null until the first draft is saved. */
  brief: (BriefWording & { generated_at: string | null }) | null;
  /** Newest first. */
  checks: BriefInputCheck[];
  organization: {
    countries: string[] | null;
    focus: string[] | null;
    founded: number | null;
    name: string;
    state: string | null;
  };
  record: BriefRecord;
};

export function withRecord(
  inputs: BriefDocumentInputs,
  change: Partial<BriefRecord>,
): BriefDocumentInputs {
  return { ...inputs, record: { ...inputs.record, ...change } };
}

/** Newest first, ties by id: the order the database returns checks in. */
export function sortChecks(checks: BriefInputCheck[]): BriefInputCheck[] {
  const compare = (left: string, right: string) =>
    left < right ? -1 : left > right ? 1 : 0;

  return [...checks].sort(
    (left, right) =>
      compare(right.checked_at ?? "", left.checked_at ?? "") ||
      compare(left.id, right.id),
  );
}

/** Everything around the author's words that a Brief shows. */
export function toBriefDocumentContext(
  inputs: BriefDocumentInputs,
): BriefDocumentContext {
  const { organization, record } = inputs;

  return {
    checks: inputs.checks,
    diligence: buildBriefDiligence({
      applicationStatus: record.application_status,
      completeApplicationReceived: record.complete_application_received,
      documentCount: record.documents,
      externalCheckCount: inputs.checks.length,
      inquiryApprovalRecorded: record.inquiry_approved,
      reviewerNoteCount: record.notes,
      scoreCount: record.scores,
      unresolvedRiskFlagCount: record.open_flags,
      unreviewedDocumentCount: record.unreviewed_documents,
    }),
    organization: {
      focus: organization.focus ?? [],
      founded: organization.founded,
      location: getOrganizationLocation({
        countries: organization.countries ?? [],
        state_of_incorporation: organization.state,
      }),
      name: organization.name,
    },
  };
}

/** The Brief as donors would read it. Null when there is no Brief. */
export function buildBriefFromInputs(
  inputs: BriefDocumentInputs,
): DonorBriefDocument | null {
  return inputs.brief
    ? buildDonorBriefDocument(toBriefDocumentContext(inputs), inputs.brief)
    : null;
}

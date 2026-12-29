/**
 * Questions that left the Complete Application but stay in the assessment
 * (the approved crosswalk, M-8). Each is answered by a reviewer, from a
 * document or in time with leadership, and recorded as an internal reviewer
 * note under the section below, with who recorded it and when.
 */
export const RELOCATED_QUESTIONS = [
  {
    documentType: null,
    how: "Ask during time with leadership.",
    key: "funding_reduction",
    question: "What would the ministry stop doing if funding fell by half?",
    title: "Funding reduction",
  },
  {
    documentType: "strategic_plan",
    how: "Read the strategic plan if one was uploaded; otherwise ask during time with leadership.",
    key: "three_year_plan",
    question: "What is the ministry's plan for the next three years?",
    title: "Three-year plan",
  },
  {
    documentType: "compensation_analysis",
    how: "Read the compensation analysis if one was uploaded; otherwise ask how pay was compared.",
    key: "compensation_benchmark",
    question: "How does the leader's pay compare with similar ministries?",
    title: "Compensation benchmark",
  },
  {
    documentType: "gift_acceptance_policy",
    how: "Read the gift acceptance policy if one was uploaded; otherwise ask during time with leadership.",
    key: "non_cash_gifts",
    question:
      "Does the ministry accept cryptocurrency or other non-cash gifts, and under what policy?",
    title: "Non-cash gifts",
  },
] as const;

export type RelocatedQuestion = (typeof RELOCATED_QUESTIONS)[number];

/** The reviewer-note section that holds a question's answer. */
export function relocatedQuestionSection(question: RelocatedQuestion) {
  return `Diligence question: ${question.title}`;
}

/** "Strategic Plan" from the Documents page is the form's "strategic_plan". */
function normalizeDocumentType(type: string) {
  return type
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_");
}

type Note = {
  created_at: string;
  note: string;
  reviewer_actor_name?: string | null;
  section: string | null;
};

/** Each question with its newest recorded answer, if there is one. */
export function getRelocatedDiligence<T extends Note>(
  notes: T[],
  documents: { document_type: string }[],
) {
  return RELOCATED_QUESTIONS.map((question) => {
    const section = relocatedQuestionSection(question);
    const answers = notes
      .filter((note) => note.section === section && note.note.trim())
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    return {
      answer: answers[0] ?? null,
      documentReceived:
        question.documentType !== null &&
        documents.some(
          (document) =>
            normalizeDocumentType(document.document_type) ===
            question.documentType,
        ),
      question,
      section,
    };
  });
}

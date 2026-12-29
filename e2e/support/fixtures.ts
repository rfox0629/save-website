/**
 * Confidential text the journey enters. Later specs check that none of it
 * reaches the ministry's findings, a donor or the public.
 */
export const DISCLOSED_LEGAL_ACTION =
  "E2E fixture: a zoning dispute in 2024, settled without payment.";
export const BOARD_ANSWER =
  "E2E fixture: our questions about the budget are rarely welcomed.";
export const DILIGENCE_ANSWER =
  "E2E fixture: new cities would pause first; training would continue.";

/**
 * A minimal, valid one-page PDF. Its content is irrelevant: document analysis
 * goes to the OpenAI stand-in, which answers with a labelled fixture.
 */
export function tinyPdf(label: string) {
  const body = [
    "%PDF-1.4",
    "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj",
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj",
    `% E2E fixture: ${label}`,
    "trailer<</Root 1 0 R>>",
    "%%EOF",
  ].join("\n");

  return Buffer.from(body, "utf8");
}

export const MOCK_OPENAI_URL = `http://127.0.0.1:${process.env.MOCK_OPENAI_PORT ?? 3199}`;

export type MockOpenAICall = {
  abandoned?: boolean;
  at: string;
  endpoint: string;
  stalled?: boolean;
};

export async function mockOpenAICalls(): Promise<MockOpenAICall[]> {
  const response = await fetch(`${MOCK_OPENAI_URL}/calls`);
  return (await response.json()) as MockOpenAICall[];
}

/** Makes the stand-in leave one kind of request unanswered, until reset. */
export async function stallMockOpenAI(endpoint: string) {
  await fetch(`${MOCK_OPENAI_URL}/control/stall`, {
    body: JSON.stringify({ endpoint }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

export async function resetMockOpenAI() {
  await fetch(`${MOCK_OPENAI_URL}/control/reset`, { method: "POST" });
}

/** Makes the stand-in's Voice Alignment syntheses report this status, until reset. */
export async function setMockAlignmentStatus(
  status: "aligned" | "insufficient_data" | "misaligned" | "partially_aligned",
) {
  const response = await fetch(`${MOCK_OPENAI_URL}/control/alignment`, {
    body: JSON.stringify({ status }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(`The OpenAI stand-in refused status ${status}.`);
  }
}

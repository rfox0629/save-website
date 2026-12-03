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

export async function mockOpenAICalls(): Promise<{ endpoint: string }[]> {
  const response = await fetch(`${MOCK_OPENAI_URL}/calls`);
  return (await response.json()) as { endpoint: string }[];
}

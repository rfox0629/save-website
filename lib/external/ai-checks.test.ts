// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { supabase } from "@/lib/supabase.fixture";

/**
 * An AI answer becomes a result only when it answers the question. Anything
 * else fails the check, which keeps the earlier evidence and is named in the
 * history (orchestrator.test.ts): silence is never "no concerns", and a
 * garbled answer is never a concern. Every answer here is a fixture.
 */

const ai = vi.hoisted(() => ({
  analyzePdf: vi.fn(),
  completeWithWebSearch: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/openai", async (original) => ({
  ...(await original<typeof import("@/lib/ai/openai")>()),
  ...ai,
}));
vi.mock("@/lib/supabase/admin", async () => {
  const { supabase } = await import("@/lib/supabase.fixture");
  return { createAdminClient: () => supabase.admin };
});

import {
  analyzeDocument,
  getDocumentAnalysis,
} from "@/lib/external/documentAnalysis";
import { searchEcfa, searchNews } from "@/lib/external/reputationCheck";

const reply = (answer: unknown) => {
  const text = typeof answer === "string" ? answer : JSON.stringify(answer);
  ai.analyzePdf.mockResolvedValue(text);
  ai.completeWithWebSearch.mockResolvedValue(text);
};
const document = {
  file_name: "e2e-bylaws.pdf",
  id: "doc-1",
  storage_path: "org-1/e2e-bylaws.pdf",
};
const analyze = () => analyzeDocument(document, getDocumentAnalysis("bylaws")!);

beforeEach(() => {
  vi.clearAllMocks();
  supabase.reset();
});

describe("a clear answer is a result", () => {
  it.each([
    [false, "pass"],
    [true, "flag"],
  ])("news: concerns_found %s", async (concerns_found, status) => {
    reply({ concern_summary: "E2E fixture", concerns_found, sources: [] });

    expect(await searchNews("E2E Ministry", "")).toEqual([
      expect.objectContaining({ source: "news_search", status }),
    ]);
  });

  it.each([
    [true, "pass"],
    [false, "not_applicable"],
  ])("ECFA: ecfa_found %s", async (ecfa_found, status) => {
    reply({ ecfa_found, sources: [], summary: "E2E fixture" });

    expect(await searchEcfa("E2E Ministry")).toEqual([
      expect.objectContaining({ source: "ecfa_search", status }),
    ]);
  });

  it.each([
    [[], "pass"],
    [["E2E: no removal process"], "flag"],
  ])("a document: concerns %j", async (concerns, status) => {
    reply({ concerns, summary: "E2E fixture" });

    expect(await analyze()).toEqual([
      expect.objectContaining({ source: "bylaws_analysis", status }),
    ]);
  });
});

describe("no clear answer is no result", () => {
  it.each([
    {},
    { concerns_found: "false" },
    { concerns_found: null },
    { concerns_found: "none", ecfa_found: "yes" },
    "I could not search the web.",
    "[]",
  ])("%j", async (answer) => {
    reply(answer);

    await expect(searchNews("E2E Ministry", "")).rejects.toThrow();
    await expect(searchEcfa("E2E Ministry")).rejects.toThrow();
  });

  it.each([{}, { concerns: null }, { concerns: "none" }, "Unreadable file."])(
    "a document: %j",
    async (answer) => {
      reply(answer);

      await expect(analyze()).rejects.toThrow();
    },
  );
});

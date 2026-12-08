// @vitest-environment node
import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadPublicPreview,
  publicPreviewSwitchedOn,
  reviewKeyMatches,
} from "@/lib/public-preview";
import {
  asCurrentStage,
  asReviewView,
  formatAsOf,
  isPreviewStage,
  parseDemonstration,
} from "@/lib/preview-demonstration";
import { publicPreviewSubject } from "@/lib/preview-view-model";

/**
 * The public preview is open to anyone, so it must read only its own
 * sanitized row, through row-level security, and stop the moment either
 * switch is off. It never reads a real record.
 */

const mocks = vi.hoisted(() => ({
  clients: [] as { key: string; options: unknown }[],
  row: null as null | { content: unknown },
  tables: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, key: string, options: unknown) => {
    mocks.clients.push({ key, options });
    const builder = {
      eq: () => builder,
      maybeSingle: async () => ({ data: mocks.row, error: null }),
      select: () => builder,
    };
    return {
      from: (table: string) => {
        mocks.tables.push(table);
        return builder;
      },
    };
  },
}));

const content = {
  notice: "E2E fixture: demonstration only.",
  organization: { legal_name: "Fixture Ministry", primary_focus: ["Discipleship"] },
  real_status: "Not assessed",
};

beforeEach(() => {
  mocks.clients = [];
  mocks.row = { content };
  mocks.tables = [];
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-anon-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
  vi.stubEnv("PUBLIC_PREVIEW_ENABLED", "");
});

describe("the switch", () => {
  it("is on unless set to false", () => {
    expect(publicPreviewSwitchedOn(undefined)).toBe(true);
    expect(publicPreviewSwitchedOn("")).toBe(true);
    expect(publicPreviewSwitchedOn("true")).toBe(true);
    expect(publicPreviewSwitchedOn("false")).toBe(false);
    expect(publicPreviewSwitchedOn(" FALSE ")).toBe(false);
  });

  it("switched off in the app, reads nothing at all", async () => {
    vi.stubEnv("PUBLIC_PREVIEW_ENABLED", "false");
    expect(await loadPublicPreview()).toBeNull();
    expect(mocks.clients).toEqual([]);
  });

  it("switched off in the database (no row visible), shows nothing", async () => {
    mocks.row = null;
    expect(await loadPublicPreview()).toBeNull();
  });
});

describe("reading the preview", () => {
  it("uses the public key with no session, and reads only its own table", async () => {
    const preview = await loadPublicPreview();
    expect(preview?.subject.organization.legal_name).toBe("Fixture Ministry");
    expect(mocks.clients).toHaveLength(1);
    expect(mocks.clients[0].key).toBe("public-anon-key");
    expect(mocks.clients[0].options).toMatchObject({
      auth: { persistSession: false },
    });
    expect(mocks.tables).toEqual(["public_preview"]);
  });

  it("shows nothing for content without an organization", async () => {
    mocks.row = { content: { notice: "No organization" } };
    expect(await loadPublicPreview()).toBeNull();
  });

  it("shows nothing for malformed content", async () => {
    mocks.row = { content: { organization: { legal_name: "" } } };
    expect(await loadPublicPreview()).toBeNull();
  });
});

describe("the demonstration subject", () => {
  it("matches no real record and is never library-visible", () => {
    const demo = parseDemonstration(content)!;
    const subject = publicPreviewSubject(demo)!;
    expect(subject.organization.id).toBe("00000000-0000-4000-8000-00000000d3e1");
    expect(subject.organization.library_visible).toBe(false);
    expect(subject.organization.notes).toBeNull();
    expect(subject.application?.id).toBe("00000000-0000-4000-8000-00000000d3e0");
  });
});

describe("the private review view", () => {
  const key = "R".repeat(43);
  const hash = createHash("sha256").update(key).digest("hex");

  it("opens only with the key whose hash the content holds", async () => {
    expect(reviewKeyMatches(key, hash)).toBe(true);
    expect(reviewKeyMatches(`${"R".repeat(42)}S`, hash)).toBe(false);
    expect(reviewKeyMatches("short", hash)).toBe(false);
    expect(reviewKeyMatches(key, null)).toBe(false);
    expect(reviewKeyMatches(undefined, hash)).toBe(false);

    mocks.row = { content: { ...content, review_key_hash: hash } };
    expect((await loadPublicPreview(key))?.review).toBe(true);
    expect(await loadPublicPreview(`${"R".repeat(42)}S`)).toBeNull();
    expect((await loadPublicPreview())?.review).toBe(false);
  });

  it("opens nothing when no review key was ever set", async () => {
    expect(await loadPublicPreview(key)).toBeNull();
  });

  it("drops the demonstration wording, keeping the content", () => {
    const demo = parseDemonstration({
      ...content,
      brief: {
        cautions: ["A caution"],
        commendations: ["A strength"],
        headline: "DEMONSTRATION: The headline",
        ministry_description: "DEMONSTRATION ONLY, not a SAVE assessment. The description.",
        recommendation_level: "Recommended",
      },
      decision: { notes: "Shown to demonstrate.", outcome: "Approved (demonstration)" },
      progress: [{ note: "Real: not yet.", state: "simulated", step: "Brief" }],
      queue: [{ fictional: true, name: "Example", stage: "Inquiry", updated: "Fictional" }],
    })!;
    const view = asReviewView(demo);
    expect(view.brief?.headline).toBe("The headline");
    expect(view.brief?.ministry_description).toBe("The description.");
    expect(view.decision?.outcome).toBe("Approved");
    expect(view.progress[0]).toMatchObject({ note: undefined, state: "done" });
    expect(view.queue[0]).toMatchObject({ fictional: false, updated: "" });
    // The notice is not rendered in the review view; everything shown is clean.
    expect(JSON.stringify({ ...view, notice: "" })).not.toMatch(/demonstrat|simulat|fictional"?:\s*true/i);
  });
});

describe("the Current Stage", () => {
  const currentStage = {
    approval: [{ state: "pending", step: "Second-reviewer approval" }],
    as_of: "2026-12-08",
    documents: [{ name: "Fixture bylaws", status: "on_file" }],
    facts: [{ label: "Founded", source: "Fixture registry", state: "verified", value: "2001" }],
    inquiry: { primary_contact_name: "E2E fixture contact" },
    next_steps: ["Finish and submit the inquiry"],
    pending: [{ item: "Board roster", owner: "Founder" }],
    progress: [
      { state: "done", step: "Registration" },
      { state: "current", step: "Inquiry" },
    ],
    status: "Inquiry started, not yet submitted",
    summary: "E2E fixture: the real position.",
  };

  // Everything the completed demonstration simulates.
  const simulated = {
    application_sections: [{ state: "simulated", summary: "Simulated", title: "Leadership" }],
    brief: {
      headline: "DEMONSTRATION: Headline",
      ministry_description: "DEMONSTRATION: Description",
      recommendation_level: "Recommended",
    },
    decision: { notes: "Demonstration", outcome: "Approved (demonstration)" },
    donor_recommendations: ["Give"],
    findings: [{ body: "Simulated", title: "Finding" }],
    queue: [{ name: "Example", stage: "Inquiry" }],
    reviewer_notes: [{ body: "Simulated", section: "Leadership" }],
    risk_flags: [{ detail: "Simulated", severity: "low", title: "Flag" }],
    score: {
      doctrine_score: 12,
      external_trust_score: 8,
      financial_score: 15,
      fruit_score: 15,
      governance_score: 12,
      leadership_score: 15,
      total_score: 77,
    },
  };

  it("names its two states", () => {
    expect(isPreviewStage("current")).toBe(true);
    expect(isPreviewStage("demo")).toBe(true);
    expect(isPreviewStage("donor")).toBe(false);
  });

  it("dates the snapshot without depending on the server's time zone", () => {
    expect(formatAsOf("2026-12-08")).toBe("8 December 2026");
    expect(formatAsOf("2027-01-31")).toBe("31 January 2027");
  });

  it("is absent until the content has one", () => {
    expect(asCurrentStage(parseDemonstration(content)!)).toBeNull();
  });

  it("carries nothing simulated: no score, finding, flag, note, Brief, approval or decision", () => {
    const demo = parseDemonstration({ ...content, ...simulated, current_stage: currentStage })!;
    const view = asCurrentStage(demo)!;
    expect(view).toMatchObject({
      application_sections: [],
      brief: null,
      decision: null,
      donor_recommendations: [],
      findings: [],
      notice: "E2E fixture: the real position.",
      queue: [],
      real_status: "Inquiry started, not yet submitted",
      reviewer_notes: [],
      risk_flags: [],
      score: null,
    });
    expect(view.progress.map((step) => step.state)).toEqual(["done", "current"]);
    expect(view.pending).toEqual([{ item: "Board roster", owner: "Founder" }]);
    expect(view.inquiry).toEqual({ primary_contact_name: "E2E fixture contact" });
    expect(JSON.stringify({ ...view, current_stage: null })).not.toMatch(/simulat|demonstrat/i);
  });

  it("does not open if anything in it is marked simulated, and the demonstration still does", () => {
    const demo = parseDemonstration({
      ...content,
      current_stage: {
        ...currentStage,
        progress: [{ state: "simulated", step: "Brief" }],
      },
    });
    expect(demo).not.toBeNull();
    expect(demo!.current_stage).toBeNull();
    expect(asCurrentStage(demo!)).toBeNull();
  });

  it("loads as a draft that is not submitted, approved or library-visible", async () => {
    mocks.row = { content: { ...content, ...simulated, current_stage: currentStage } };
    const preview = await loadPublicPreview(undefined, "current");
    expect(preview?.stage).toBe("current");
    expect(preview?.review).toBe(false);
    expect(preview?.demo.score).toBeNull();
    expect(preview?.subject.application?.status).toBe("draft");
    expect(preview?.subject.organization.library_visible).toBe(false);

    const demo = await loadPublicPreview(undefined, "demo");
    expect(demo?.stage).toBe("demo");
    expect(demo?.demo.score?.total_score).toBe(77);
  });

  it("opens nothing when the content has no Current Stage", async () => {
    expect(await loadPublicPreview(undefined, "current")).toBeNull();
  });

  it("opens in the private review view too, unchanged, and only with the key", async () => {
    const key = "R".repeat(43);
    const hash = createHash("sha256").update(key).digest("hex");
    mocks.row = { content: { ...content, current_stage: currentStage, review_key_hash: hash } };
    const preview = await loadPublicPreview(key, "current");
    expect(preview?.review).toBe(true);
    expect(preview?.demo.real_status).toBe("Inquiry started, not yet submitted");
    expect(await loadPublicPreview(`${"R".repeat(42)}S`, "current")).toBeNull();
  });
});

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A new account's application starts at `inquiry_submitted` before any
 * inquiry exists, so the portal told a ministry that had just registered that
 * its inquiry was "under review", with nothing to do next. It now sends the
 * ministry to the inquiry until the inquiry has been submitted.
 */

const context = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

// lib/ministry is imported for real, apart from loading the context; these
// are the server-only modules it would otherwise pull in.
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/view-mode", () => ({ getViewerContext: vi.fn() }));
vi.mock("@/components/portal/ministry-nav", () => ({
  MinistryNav: () => null,
}));
vi.mock("@/lib/ministry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ministry")>()),
  requireMinistryContext: async () => context.value,
}));

import PortalPage from "@/app/(auth)/portal/page";
import { getAssessmentStage } from "@/lib/assessment-stages";

function portal(
  status: string,
  inquiry: { submittedAt: string | null } | null,
): Record<string, unknown> {
  return {
    application: { decision_notes: null, id: "app-1", status },
    canPreview: false,
    currentViewMode: "ministry",
    documents: [],
    inquiry,
    latestInquiryDecline: null,
    latestInquiryRequest: null,
    organization: { id: "org-1", legal_name: "Unit fixture ministry" },
    publishedBrief: null,
    realRole: "ministry",
    stage: getAssessmentStage({ status }),
    userId: "user-1",
  };
}

async function renderPortal(searchParams: { welcome?: string } = {}) {
  render(await PortalPage({ searchParams }));
}

beforeEach(() => {
  context.value = {};
});

describe("the ministry portal's next step", () => {
  it("sends a newly registered ministry to start its inquiry", async () => {
    context.value = portal("inquiry_submitted", null);

    await renderPortal({ welcome: "1" });

    expect(
      screen
        .getByRole("link", { name: "Start your inquiry" })
        .getAttribute("href"),
    ).toBe("/portal/inquiry");
    expect(screen.queryByText("Inquiry under review")).toBeNull();
    expect(screen.queryByText(/complete your SAVE application/i)).toBeNull();
  });

  it("brings a ministry back to an inquiry it has started but not sent", async () => {
    context.value = portal("draft", { submittedAt: null });

    await renderPortal();

    expect(
      screen.getByRole("link", { name: "Continue your inquiry" }),
    ).toBeTruthy();
  });

  it("says the inquiry is under review once it has been submitted", async () => {
    context.value = portal("inquiry_submitted", {
      submittedAt: "2026-12-01T12:00:00Z",
    });

    await renderPortal();

    expect(screen.getByText("Inquiry under review")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /your inquiry/i })).toBeNull();
    // The five approved stages, in order (M-9).
    expect(
      screen.getAllByText(/^[1-5]\. /).map((node) => node.textContent),
    ).toEqual([
      "1. Initial Inquiry",
      "2. Complete Application",
      "3. Voice Alignment",
      "4. Assessment & Due Diligence",
      "5. Independent Approval & SAVE Brief",
    ]);
  });
});

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { VettingForm } from "@/components/forms/vetting-form";
import { type VettingFormValues } from "@/lib/vetting";
import { completeVettingAnswers } from "@/lib/vetting-answers.fixture";
import { EMPTY_INQUIRY_CONTEXT } from "@/lib/vetting-inquiry-context";

/**
 * A Complete Application step refused by Next used to show an error beside
 * only two of its fields; for any other answer nothing on the page said what
 * was wrong. Each step now lists every problem in one announced summary, and
 * each field shows its own message and is marked invalid.
 */

const saveVettingDraft = vi.fn(async () => ({ applicationId: "app-pilot" }));

vi.mock("@/app/actions/vetting", () => ({
  saveVettingDraft: () => saveVettingDraft(),
  submitVetting: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/components/portal/ministry-nav", () => ({
  MinistryNav: () => null,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: () => ({ insert: vi.fn() }),
    storage: { from: () => ({ upload: vi.fn() }) },
  }),
}));

function renderStep(
  initialStep: number,
  initialValues: Partial<VettingFormValues>,
) {
  return render(
    <VettingForm
      applicationId="app-pilot"
      applicationStatus="inquiry_approved"
      canPreview={false}
      currentViewMode="ministry"
      initialStep={initialStep}
      initialValues={{ ...completeVettingAnswers, ...initialValues }}
      inquiryContext={EMPTY_INQUIRY_CONTEXT}
      organizationId="org-pilot"
      readOnly={false}
      submittedAt={null}
      uploadedDocuments={{}}
    />,
  );
}

function field(container: HTMLElement, name: string) {
  const element = container.querySelector<HTMLElement>(`[name="${name}"]`);
  expect(element, `field ${name}`).not.toBeNull();
  return element!;
}

function describedText(container: HTMLElement, element: HTMLElement) {
  const ids = element.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids
    .map((id) => container.querySelector(`#${CSS.escape(id)}`)?.textContent)
    .join(" ");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("a refused step says everything that is wrong", () => {
  it("lists each problem and marks each field, not just the first", async () => {
    const user = userEvent.setup();
    const { container } = renderStep(1, {
      leader_conversion_narrative: "",
      leadership_conflict_notes: "",
    });

    await user.click(screen.getByRole("button", { name: "Next" }));

    const summary = await screen.findByRole("alert");
    expect(within(summary).getByText(/2 answers on this step/)).toBeTruthy();
    expect(
      within(summary).getByText("Describe the lead leader's call to ministry."),
    ).toBeTruthy();
    expect(
      within(summary).getByText("Describe the leadership conflict history."),
    ).toBeTruthy();

    const notes = field(container, "leadership_conflict_notes");
    expect(notes.getAttribute("aria-invalid")).toBe("true");
    expect(describedText(container, notes)).toBe(
      "Describe the leadership conflict history.",
    );
    expect(saveVettingDraft).not.toHaveBeenCalled();
  });

  it("refuses an answer that only fails a rule joining two fields", async () => {
    const user = userEvent.setup();
    const { container } = renderStep(4, {
      overhead_expense_pct: 30,
      program_expense_pct: 80,
    });

    await user.click(screen.getByRole("button", { name: "Next" }));

    const summary = await screen.findByRole("alert");
    expect(
      within(summary).getByText(
        "Program and overhead percentages must sum to 100 or less.",
      ),
    ).toBeTruthy();
    expect(
      field(container, "overhead_expense_pct").getAttribute("aria-invalid"),
    ).toBe("true");
    expect(saveVettingDraft).not.toHaveBeenCalled();
  });

  it("explains a missing number in plain words", async () => {
    const user = userEvent.setup();
    const { container } = renderStep(4, {});

    await user.clear(field(container, "program_expense_pct"));
    await user.click(screen.getByRole("button", { name: "Next" }));

    const summary = await screen.findByRole("alert");
    expect(
      within(summary).getByText(
        "Enter program expenses as a whole-number percentage from 0 to 100.",
      ),
    ).toBeTruthy();
  });

  it("takes the ministry to a field from the summary, and clears once fixed", async () => {
    const user = userEvent.setup();
    const { container } = renderStep(1, {
      leader_conversion_narrative: "E2E fixture: called while serving abroad.",
      leadership_conflict_notes: "",
    });

    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(
      await screen.findByRole("button", {
        name: "Describe the leadership conflict history.",
      }),
    );
    const notes = field(container, "leadership_conflict_notes");
    expect(document.activeElement).toBe(notes);

    await user.type(notes, "No conflicts in ten years.");
    await user.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => expect(saveVettingDraft).toHaveBeenCalledOnce());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(notes.getAttribute("aria-invalid")).toBeNull();
  });

  it("drops a message when its answer changes, before the next check", async () => {
    const user = userEvent.setup();
    const { container } = renderStep(1, {
      compensation_set_by_board: undefined,
      leadership_conflict_notes: "",
    });

    await user.click(screen.getByRole("button", { name: "Next" }));
    const summary = await screen.findByRole("alert");
    expect(within(summary).getByText(/2 answers on this step/)).toBeTruthy();

    const notes = field(container, "leadership_conflict_notes");
    await user.type(notes, "None.");
    expect(notes.getAttribute("aria-invalid")).toBeNull();
    expect(within(summary).getByText(/One answer on this step/)).toBeTruthy();
    expect(within(summary).getByText("Choose Yes or No.")).toBeTruthy();

    // A Yes/No answer is set by a button, not typed.
    await user.click(
      within(
        screen.getByRole("group", {
          name: "Is the lead leader's compensation set by the board without their vote?",
        }),
      ).getByRole("button", { name: "Yes" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Choose Yes or No.")).toBeNull();
    expect(saveVettingDraft).not.toHaveBeenCalled();
  });

  it("takes the ministry to a Yes/No question too", async () => {
    const user = userEvent.setup();
    renderStep(1, { compensation_set_by_board: undefined });

    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(
      await screen.findByRole("button", { name: "Choose Yes or No." }),
    );

    expect(document.activeElement).toBe(
      screen.getByRole("group", {
        name: "Is the lead leader's compensation set by the board without their vote?",
      }),
    );
  });
});

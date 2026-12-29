import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { VettingForm } from "@/components/forms/vetting-form";
import { completeVettingAnswers } from "@/lib/vetting-answers.fixture";
import {
  EMPTY_INQUIRY_CONTEXT,
  type InquiryContext,
} from "@/lib/vetting-inquiry-context";

/**
 * Two Complete Application regressions:
 *
 * - the Yes/No toggles conveyed their selection with a background colour only,
 *   so assistive technology could not tell which option was chosen;
 * - a document chosen on the last step, which has no Next button, reached
 *   SAVE only at final Submit and a reload discarded it.
 */

const saveVettingDraft = vi.fn(
  async (values: unknown, applicationId: string | null) => ({
    applicationId: applicationId ?? "app-pilot",
    receivedValues: values,
  }),
);
const submitVetting = vi.fn(
  async (values: unknown, applicationId: string | null) => ({
    applicationId,
    ok: true,
    receivedValues: values,
  }),
);

vi.mock("@/app/actions/vetting", () => ({
  saveVettingDraft: (values: unknown, applicationId: string | null) =>
    saveVettingDraft(values, applicationId),
  submitVetting: (values: unknown, applicationId: string | null) =>
    submitVetting(values, applicationId),
}));

vi.mock("@/components/portal/ministry-nav", () => ({
  MinistryNav: () => null,
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const upload = vi.fn(async () => ({ error: null }));
const insert = vi.fn(async () => ({ error: null }));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "ministry-user-1" } } }),
    },
    from: () => ({ insert }),
    storage: { from: () => ({ upload }) },
  }),
}));

function renderForm(overrides: Record<string, unknown> = {}) {
  return render(
    <VettingForm
      applicationId="app-pilot"
      applicationStatus="inquiry_approved"
      canPreview={false}
      currentViewMode="ministry"
      initialValues={{}}
      inquiryContext={EMPTY_INQUIRY_CONTEXT}
      organizationId="org-pilot"
      readOnly={false}
      submittedAt={null}
      uploadedDocuments={{}}
      {...overrides}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the Yes/No toggles say which option is chosen", () => {
  it("exposes a pressed state rather than colour alone", () => {
    renderForm({
      initialStep: 1,
      initialValues: { compensation_set_by_board: true },
    });

    const yes = screen.getAllByRole("button", { name: "Yes" })[0];
    const no = screen.getAllByRole("button", { name: "No" })[0];

    expect(yes).toHaveAttribute("aria-pressed", "true");
    expect(no).toHaveAttribute("aria-pressed", "false");
  });

  it("moves the pressed state when the answer changes", async () => {
    const user = userEvent.setup();
    renderForm({
      initialStep: 1,
      initialValues: { compensation_set_by_board: false },
    });

    const yes = screen.getAllByRole("button", { name: "Yes" })[0];
    expect(yes).toHaveAttribute("aria-pressed", "false");

    await user.click(yes);

    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Yes" })[0]).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });
});

describe("an unfinished application reopens where it left off", () => {
  it("renders the step it was given rather than always the first", () => {
    renderForm({ initialStep: 7 });

    expect(
      screen.getByRole("heading", { name: /Documents & Attestation/i }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Submit Complete Application" }),
    ).toBeTruthy();
  });

  it("offers a draft save on the last step, which has no Next", async () => {
    const user = userEvent.setup();
    renderForm({ initialStep: 7 });

    const save = screen.getByRole("button", { name: /Save draft/i });
    await user.click(save);

    await waitFor(() => expect(saveVettingDraft).toHaveBeenCalled());
    expect(submitVetting).not.toHaveBeenCalled();
  });
});

describe("a chosen document persists immediately", () => {
  it("uploads and records it without waiting for Submit", async () => {
    const user = userEvent.setup();
    const { container } = renderForm({ initialStep: 7 });

    const input = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const file = new File(["%PDF-1.4"], "budget.pdf", {
      type: "application/pdf",
    });

    await user.upload(input, file);

    await waitFor(() => expect(upload).toHaveBeenCalled());
    await waitFor(() => expect(insert).toHaveBeenCalled());
    expect(submitVetting).not.toHaveBeenCalled();

    // A path of its own, and never an overwrite of a file already sent.
    expect(upload).toHaveBeenCalledWith(
      expect.stringMatching(
        /^org-pilot\/vetting\/[a-z0-9_]+\/[0-9a-f-]{32,36}-budget\.pdf$/,
      ),
      file,
      { cacheControl: "3600", upsert: false },
    );

    // Evidence provenance: the uploader comes from the authenticated session,
    // not from a prop the client could set.
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ uploaded_by: "ministry-user-1" }),
    );
  });
});

describe("documents SAVE already holds", () => {
  it("shows them again after a reload instead of asking for them twice", () => {
    renderForm({
      initialStep: 7,
      uploadedDocuments: {
        budget: {
          fileName: "budget.pdf",
          storagePath: "org-pilot/vetting/budget/budget.pdf",
        },
      },
    });

    expect(screen.getByText(/Uploaded: budget\.pdf/i)).toBeTruthy();
  });
});

describe("answers carried over from the inquiry (M-8)", () => {
  function context(overrides: Partial<InquiryContext>) {
    return { inquiryContext: { ...EMPTY_INQUIRY_CONTEXT, ...overrides } };
  }

  const next = () => screen.getByRole("button", { name: "Next" });
  const textbox = (name: string) =>
    screen.getByRole("textbox", { name }) as HTMLInputElement;

  it("shows them first, and asks what has changed only when something has", async () => {
    const user = userEvent.setup();
    renderForm(
      context({
        sections: [
          {
            rows: [{ label: "Board size", value: "5" }],
            title: "Leadership",
          },
        ],
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Confirm Your Inquiry" }),
    ).toBeTruthy();
    expect(screen.getByText("Board size")).toBeTruthy();
    expect(screen.queryByLabelText("What has changed?")).toBeNull();

    await user.click(
      within(
        screen.getByRole("group", {
          name: "Are your inquiry answers still accurate?",
        }),
      ).getByRole("button", { name: "No" }),
    );
    await user.click(next());

    expect(
      within(await screen.findByRole("alert")).getByText(
        "Say what has changed since your inquiry.",
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText("What has changed?")).toBeTruthy();
  });

  it("asks the five-year risk questions again only when the inquiry needs it", () => {
    const { unmount } = renderForm(context({ riskReconfirmation: false }));
    expect(screen.queryByText(/in the last five years\?/)).toBeNull();
    unmount();

    const asked = renderForm(context({ riskReconfirmation: true }));
    expect(screen.getAllByText(/in the last five years\?/)).toHaveLength(3);
    asked.unmount();

    // One submitted before they were asked again has no answers to show.
    renderForm({ ...context({ riskReconfirmation: true }), readOnly: true });
    expect(screen.queryByText(/in the last five years\?/)).toBeNull();
  });

  it("offers a suggestion, and saves it only once the ministry uses it", async () => {
    const user = userEvent.setup();
    renderForm({
      ...context({ keyMetric: "Baptisms", peopleReached: 1200 }),
      initialStep: 5,
      initialValues: {
        ...completeVettingAnswers,
        primary_output_count: undefined,
        primary_output_unit: "",
      },
    });

    const count = screen.getByRole("spinbutton", { name: "How many" });
    expect(screen.getByText(/1,200 unique people reached/)).toBeTruthy();
    expect(count).toHaveValue(null);

    await user.click(next());
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(saveVettingDraft).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Use this answer" }));
    expect(count).toHaveValue(1200);
    expect(textbox("Of what")).toHaveValue("people reached");
    expect(
      screen.queryByRole("button", { name: "Use this answer" }),
    ).toBeNull();

    // Still the ministry's to correct.
    await user.clear(count);
    await user.type(count, "950");
    await user.click(next());

    await waitFor(() => expect(saveVettingDraft).toHaveBeenCalledOnce());
    expect(saveVettingDraft.mock.calls[0]![0]).toMatchObject({
      primary_output_count: 950,
      primary_output_unit: "people reached",
    });
  });

  it("never offers to replace an answer already written", () => {
    renderForm({
      ...context({ fundingRationale: "E2E fixture: train more leaders." }),
      initialStep: 5,
      initialValues: { funding_impact: "E2E fixture: my own answer." },
    });

    expect(screen.getByText(/train more leaders/)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Start from this answer" }),
    ).toBeNull();
  });

  it("asks for church partners only when they fund the ministry", () => {
    const { unmount } = renderForm({ initialStep: 6 });
    expect(screen.queryByText("Church Partner 1")).toBeNull();
    unmount();

    renderForm({ ...context({ churchPartners: true }), initialStep: 6 });
    expect(screen.getByText("Church Partner 1")).toBeTruthy();
  });

  it("offers the lead leader's name for the signature, unsigned until used", async () => {
    const user = userEvent.setup();
    renderForm({ ...context({ leadName: "E2E Leader" }), initialStep: 7 });

    expect(textbox("Signatory Name")).toHaveValue("");
    await user.click(
      screen.getByRole("button", { name: "Sign with this name" }),
    );
    expect(textbox("Signatory Name")).toHaveValue("E2E Leader");
  });
});

describe("questions asked only when they apply", () => {
  it("asks about a lapse only of a current or former ECFA member", async () => {
    const user = userEvent.setup();
    renderForm({
      initialStep: 6,
      inquiryContext: { ...EMPTY_INQUIRY_CONTEXT, earlierEcfaNo: true },
    });
    const lapse = () =>
      screen.queryByText("Has your membership ever lapsed or been revoked?");
    const membership = screen.getByRole("combobox", {
      name: /member of ECFA/,
    });

    expect(membership).toHaveValue("");
    expect(screen.getByText(/You answered No when this question/)).toBeTruthy();
    expect(lapse()).toBeNull();

    await user.selectOptions(membership, "Former member");
    expect(lapse()).toBeTruthy();
    await user.selectOptions(membership, "Never a member");
    expect(lapse()).toBeNull();
  });

  it("asks for a policy only when the ministry says it has one", async () => {
    const user = userEvent.setup();
    renderForm({ initialStep: 3 });
    const label = "Your whistleblower policy";

    expect(screen.queryByLabelText(label)).toBeNull();
    await user.click(
      within(
        screen.getByRole("group", { name: "Whistleblower Policy" }),
      ).getByRole("button", { name: "Yes" }),
    );
    expect(screen.getByLabelText(label)).toBeTruthy();
  });
});

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VoiceAlignmentResponseForm } from "@/components/forms/voice-alignment-response-form";

/**
 * The recommendation options sat inside the question's own <label>, so a
 * screen reader announced them without names and could not tell "Yes" from
 * "No". Each question is now a named group and each option is named by its
 * own text.
 */

function renderForm(requestType: "external" | "internal") {
  return render(
    <VoiceAlignmentResponseForm
      requestType={requestType}
      respondentEmail="respondent@example.test"
      respondentName="Unit fixture respondent"
      token="token-1"
    />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([
  ["internal", "Would you trust this leader with greater responsibility?"],
  ["external", "Would you recommend this organization for support?"],
] as const)("the %s questionnaire", (requestType, question) => {
  it("names the question and each of its options", () => {
    renderForm(requestType);

    const group = screen.getByRole("group", { name: question });

    for (const name of ["Yes", "With some caution", "No"]) {
      expect(within(group).getByRole("radio", { name })).toBeTruthy();
    }
  });

  it("records the option chosen by its name", async () => {
    const fetchMock = vi.fn<
      (url: string, init?: RequestInit) => Promise<Response>
    >(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderForm(requestType);

    const group = screen.getByRole("group", { name: question });
    await user.click(
      within(group).getByRole("radio", { name: "With some caution" }),
    );
    expect(
      (
        within(group).getByRole("radio", {
          name: "With some caution",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);

    await user.click(
      screen.getByRole("button", { name: "Share Your Perspective" }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body));
    const field =
      requestType === "internal"
        ? "trustRecommendation"
        : "supportRecommendation";
    expect(body[field]).toBe("With some caution");
  });
});

describe("the board member question (M-6)", () => {
  const RATING = /empowered to challenge leadership/;

  it("asks for a rating and an explanation only of a board member", async () => {
    const user = userEvent.setup();
    renderForm("internal");
    const board = screen.getByRole("group", {
      name: "Do you serve on the organization’s board?",
    });

    expect(within(board).queryAllByRole("radio", { checked: true })).toEqual(
      [],
    );
    expect(screen.queryByRole("group", { name: RATING })).toBeNull();

    await user.click(within(board).getByRole("radio", { name: "Yes" }));
    expect(screen.getByRole("group", { name: RATING })).toBeTruthy();
    expect(screen.getByLabelText("Please explain your rating.")).toBeTruthy();

    await user.click(within(board).getByRole("radio", { name: "No" }));
    expect(screen.queryByRole("group", { name: RATING })).toBeNull();
  });

  it("is not asked of an external respondent", () => {
    renderForm("external");

    expect(screen.queryByText(/serve on the organization’s board/)).toBeNull();
  });
});

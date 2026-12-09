import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ViewModeSwitcher } from "@/components/app/view-mode-switcher";

/**
 * Staff switch between their workspace and the donor library. There is no
 * ministry option: the sample ministry it showed was removed, and staff never
 * open a real ministry's portal.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

describe("ViewModeSwitcher", () => {
  it("offers staff their workspace and the donor library only", () => {
    render(<ViewModeSwitcher canPreview currentViewMode="admin" />);

    const picker = screen.getByLabelText("Select preview mode");
    const options = Array.from(
      picker.querySelectorAll("option"),
      (option) => option.textContent,
    );

    expect(options).toEqual(["Admin", "Donor"]);
  });

  it("shows nothing to someone who cannot preview", () => {
    const { container } = render(
      <ViewModeSwitcher canPreview={false} currentViewMode="ministry" />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

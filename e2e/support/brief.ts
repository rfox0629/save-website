import { expect, type Page } from "@playwright/test";

import { declareNoConflict } from "./ui";

export const APPROVAL_BANNER =
  "You are approving exactly what donors will see. Anything in the grey area is for staff only.";

/** The second reviewer approves on the Brief review screen. */
export async function approveAsSecondReviewer(
  page: Page,
  applicationId: string,
) {
  await page.goto(`/applications/${applicationId}/brief/review`);
  await expect(page.getByText(APPROVAL_BANNER)).toBeVisible();
  await declareNoConflict(page, "second_reviewer");
  const concerns = page.locator("[data-concerns-addressed]");
  if (await concerns.count()) {
    // Unchecked by default; the caution covers it.
    await expect(concerns).not.toBeChecked();
    await concerns.check();
  }
  await page.getByRole("button", { name: "Approve this Brief" }).click();
  await expect(
    page.getByText("A second reviewer approved this exact Brief."),
  ).toBeVisible({
    timeout: 20_000,
  });
}

/** The assessment lead records SAVE's formal decision. */
export async function recordApproval(page: Page) {
  const decision = page.locator("#decision");
  await decision.getByLabel("SAVE decision").selectOption("approved");
  await decision
    .getByLabel("Decision notes for the ministry")
    .fill("E2E fixture: approved after independent review.");
  const record = decision.getByRole("button", { name: "Record SAVE decision" });
  await expect(record).toBeDisabled();
  await declareNoConflict(decision, "assessment_lead");
  await record.click();
  await expect(page.getByText(/SAVE decision recorded: Approved/)).toBeVisible({
    timeout: 20_000,
  });
}

/** The assessment lead publishes from the Brief editor. */
export async function publish(page: Page, applicationId: string) {
  await page.goto(`/applications/${applicationId}/brief`);
  const button = page.getByRole("button", { name: "Publish to donors" });
  await expect(button).toBeDisabled();
  await declareNoConflict(page, "assessment_lead");
  await button.click();
  await expect(page.getByText("Donor brief published.")).toBeVisible({
    timeout: 20_000,
  });
}

/** The assessment lead lists the ministry in the donor library. */
export async function listInLibrary(page: Page, applicationId: string) {
  await page.goto(`/applications/${applicationId}`);
  await page.getByRole("button", { name: "List in library" }).click();
  await expect(
    page.getByRole("button", { name: "Remove from library" }),
  ).toBeVisible({
    timeout: 20_000,
  });
}

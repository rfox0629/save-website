import { expect, type Page } from "@playwright/test";

import type { Identity } from "./identities";

export async function signIn(page: Page, identity: Identity, redirectTo?: string) {
  const url = redirectTo
    ? `/login?redirectTo=${encodeURIComponent(redirectTo)}`
    : "/login";
  await page.goto(url);
  await page.locator("#email").fill(identity.email);
  await page.locator("#password").fill(identity.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((current) => !current.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
}

/** Signs out by clearing the session, the way an expired session would look. */
export async function signOut(page: Page) {
  await page.context().clearCookies();
}

/** Tick a CheckboxCard-style option identified by its visible label. */
export async function tickOption(page: Page, label: string) {
  const box = page
    .locator("label", { hasText: label })
    .locator('input[type="checkbox"]')
    .first();
  if (!(await box.isChecked())) {
    await box.check();
  }
}

/**
 * Choose Yes or No on a two-button question. The buttons carry aria-pressed,
 * and the question text sits in the same field wrapper.
 */
export async function answerYesNo(
  page: Page,
  question: string | RegExp,
  answer: "Yes" | "No",
) {
  const field = page
    .locator("div", { has: page.getByText(question) })
    .filter({ has: page.getByRole("button", { name: answer, exact: true }) })
    .last();
  await field.getByRole("button", { name: answer, exact: true }).click();
  await expect(
    field.getByRole("button", { name: answer, exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
}

/**
 * Choose a 1 to 5 self-rating. The buttons carry aria-pressed inside a group
 * labelled by the question.
 */
export async function chooseRating(page: Page, question: string, rating: number) {
  const group = page.getByRole("group", { name: question });
  await group.getByRole("button", { name: String(rating), exact: true }).click();
  await expect(
    group.getByRole("button", { name: String(rating), exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
}

export async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.getByText(text).first()).toBeVisible({ timeout: 30_000 });
}

/**
 * How far below the preview bar the staff side rail starts, in whole pixels:
 * negative when the bar covers the top of the rail (and its SAVE logo).
 */
export async function railGapBelowBar(page: Page) {
  const rail = page.locator("aside").first();
  await expect(rail).toBeVisible();
  const [railBox, barBox] = await Promise.all([
    rail.boundingBox(),
    page.locator("#preview-bar").boundingBox(),
  ]);
  return railBox && barBox ? Math.round(railBox.y - (barBox.y + barBox.height)) : null;
}

import { expect, type Locator, type Page } from "@playwright/test";

import type { Identity } from "./identities";
import { totpCode } from "./totp";

/** Signs in through the page; staff also give their authenticator's code. */
export async function signIn(
  page: Page,
  identity: Identity,
  redirectTo?: string,
) {
  await signInWithPassword(page, identity, redirectTo);

  if (identity.totpSecret) {
    await giveCode(page, identity.totpSecret);
  }
}

/** Answers the sign-in code page, and waits to be sent on from it. */
export async function giveCode(page: Page, secret: string) {
  await page.waitForURL(/\/staff-access/, { timeout: 30_000 });
  await page.getByLabel("6-digit code").fill(totpCode(secret));
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.waitForURL(
    (current) => !current.pathname.startsWith("/staff-access"),
    {
      timeout: 30_000,
    },
  );
}

export async function signInWithPassword(
  page: Page,
  identity: Identity,
  redirectTo?: string,
) {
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
export async function chooseRating(
  page: Page,
  question: string,
  rating: number,
) {
  const group = page.getByRole("group", { name: question });
  await group
    .getByRole("button", { name: String(rating), exact: true })
    .click();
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
  return railBox && barBox
    ? Math.round(railBox.y - (barBox.y + barBox.height))
    : null;
}

/**
 * Complete a conflict-of-interest declaration (founder decision, December
 * 2026). `scope` is the page or a section holding exactly one declaration of
 * this role. Nothing is pre-selected, so both parts are filled every time.
 */
export async function declareNoConflict(
  scope: Page | Locator,
  role: "assessment_lead" | "brief_author" | "second_reviewer",
  relationships = "None",
) {
  // The one that is open: a collapsed form keeps its own.
  const fieldset = scope.locator(`[data-declaration="${role}"]:visible`);
  await expect(fieldset).toBeVisible();
  await expect(fieldset.locator('input[type="radio"]:checked')).toHaveCount(0);
  await fieldset.locator("textarea").fill(relationships);
  await fieldset
    .getByLabel(
      "I have no conflict of interest that prevents me from acting on this assessment.",
    )
    .check();
}

export async function declareConflict(
  scope: Page | Locator,
  role: "assessment_lead" | "brief_author" | "second_reviewer",
  relationships: string,
) {
  // The one that is open: a collapsed form keeps its own.
  const fieldset = scope.locator(`[data-declaration="${role}"]:visible`);
  await fieldset.locator("textarea").fill(relationships);
  await fieldset
    .getByLabel(
      "I have a conflict of interest that prevents me from acting on this assessment.",
    )
    .check();
}

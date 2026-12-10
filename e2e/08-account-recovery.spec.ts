import { randomBytes } from "node:crypto";

import { expect, test, type Browser } from "@playwright/test";

import { adminClient } from "./support/env";
import { loadRunState } from "./support/identities";
import { signIn } from "./support/ui";

/**
 * Stage 8 — account recovery. A person who has forgotten their password asks
 * for a reset link from the sign-in page, opens it in the same browser, sets a
 * new password and lands on their own home. The request answers the same way
 * whether or not an account exists, and the reset page refuses a browser the
 * link did not sign in.
 *
 * The reset email is read from the local stack's mail catcher (Mailpit), so
 * `supabase start` must not exclude it.
 */
test.describe.configure({ mode: "serial" });

const MAILPIT = process.env.E2E_MAILPIT_URL ?? "http://127.0.0.1:54324";

const NO_ACCOUNT_ANSWER =
  "If an account uses that email, a reset link is on its way.";

function newPassword() {
  return `E2e-${randomBytes(12).toString("base64url")}`;
}

type MailpitSummary = { ID: string; To: { Address: string }[] };

/** The reset link from the newest email to `email`, waiting for it to arrive. */
async function resetLinkFor(email: string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${MAILPIT}/api/v1/messages?limit=50`);
    expect(
      response.ok,
      "Mailpit is reachable (do not exclude it from supabase start)",
    ).toBe(true);
    const { messages } = (await response.json()) as {
      messages: MailpitSummary[];
    };
    const message = messages.find((item) =>
      item.To.some((to) => to.Address.toLowerCase() === email.toLowerCase()),
    );
    if (message) {
      const full = (await (
        await fetch(`${MAILPIT}/api/v1/message/${message.ID}`)
      ).json()) as {
        HTML: string;
        Text: string;
      };
      const href =
        /href="([^"]*verify[^"]*)"/.exec(full.HTML)?.[1] ??
        /(https?:\/\/\S*verify\S*)/.exec(full.Text)?.[1];
      expect(href, "the email carries a reset link").toBeTruthy();
      return href!.replace(/&amp;/g, "&");
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No reset email reached ${email}`);
}

async function freshPage(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

const identity = {
  displayName: "E2E fixture recovery donor",
  email: "",
  password: newPassword(),
  role: "donor" as const,
  userId: undefined as string | undefined,
};

test.beforeAll(async () => {
  const { runId } = loadRunState();
  identity.email = `e2e-recovery-${runId}@example.test`;
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email: identity.email,
    email_confirm: true,
    password: identity.password,
  });
  expect(error).toBeNull();
  identity.userId = data.user!.id;
  const { error: profileError } = await admin.from("profiles").insert({
    display_name: identity.displayName,
    id: identity.userId,
    role: "donor",
  });
  expect(profileError).toBeNull();
});

test.afterAll(async () => {
  if (identity.userId) {
    const admin = adminClient();
    await admin.from("profiles").delete().eq("id", identity.userId);
    await admin.auth.admin.deleteUser(identity.userId);
  }
});

test("the reset request answers the same with or without an account", async ({
  browser,
}) => {
  const { context, page } = await freshPage(browser);
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(
    page.getByRole("heading", { name: "Reset your password" }),
  ).toBeVisible();

  await page.getByLabel("Email").fill("e2e-no-such-account@example.test");
  await page.getByRole("button", { name: "Email me a reset link" }).click();
  await expect(page.getByRole("status")).toContainText(NO_ACCOUNT_ANSWER);
  await context.close();
});

test("a reset link, opened where it was requested, sets a new password", async ({
  browser,
}) => {
  const { context, page } = await freshPage(browser);
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(identity.email);
  await page.getByRole("button", { name: "Email me a reset link" }).click();
  await expect(page.getByRole("status")).toContainText(NO_ACCOUNT_ANSWER);

  // Another browser cannot use the link: the reset page offers a new one.
  const link = await resetLinkFor(identity.email);
  const other = await freshPage(browser);
  await other.page.goto("/reset-password");
  await expect(
    other.page.getByText("This reset link is invalid or has expired"),
  ).toBeVisible();
  await expect(
    other.page.getByRole("link", { name: "Request a new link" }),
  ).toHaveAttribute("href", "/forgot-password");
  await expect(
    other.page.getByLabel("New password", { exact: true }),
  ).toHaveCount(0);
  await other.context.close();

  // The browser that asked: the link signs it in and opens the reset form.
  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password$/);
  await page.getByLabel("New password", { exact: true }).fill("short");
  await page.getByLabel("Confirm new password").fill("short");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page).toHaveURL(/\/reset-password$/);

  const oldPassword = identity.password;
  identity.password = newPassword();
  await page
    .getByLabel("New password", { exact: true })
    .fill(identity.password);
  await page.getByLabel("Confirm new password").fill(identity.password);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page).toHaveURL(/\/donors/);
  await context.close();

  // The new password signs in; the old one no longer does.
  const fresh = await freshPage(browser);
  await signIn(fresh.page, identity);
  await expect(fresh.page).toHaveURL(/\/donors/);
  await fresh.context.close();

  const stale = await freshPage(browser);
  await stale.page.goto("/login");
  await stale.page.locator("#email").fill(identity.email);
  await stale.page.locator("#password").fill(oldPassword);
  await stale.page
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(stale.page).toHaveURL(/\/login/);
  await stale.context.close();
});

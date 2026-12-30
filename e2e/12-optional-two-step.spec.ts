import { randomBytes } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { adminClient, passwordOnlyClient } from "./support/env";
import { loadRunState, type Identity } from "./support/identities";
import { createStaff } from "./support/staff";
import { totpCode } from "./support/totp";
import { signInWithPassword, signOut } from "./support/ui";

/**
 * Stage 12 — the same build with STAFF_TWO_STEP_SIGN_IN=optional.
 *
 * Staff may then sign in without an authenticator. Nothing else opens: whoever
 * has one still gives a code, the rules are still accepted, roles still hold,
 * and the database keeps asking for the second step. Where the setting is
 * absent the very same session is stopped, which is the default everywhere.
 */
const REQUIRED = `http://127.0.0.1:${Number(process.env.E2E_PORT ?? 3100)}`;
const OPTIONAL = `http://127.0.0.1:${Number(process.env.E2E_PORT ?? 3100) + 1}`;

test.skip(Boolean(process.env.E2E_BASE_URL), "needs its own server");
test.use({ baseURL: OPTIONAL });

function newStaff(role: "admin" | "reviewer"): Promise<Identity> {
  const tag = randomBytes(4).toString("hex");

  return createStaff(
    {
      displayName: `E2E Optional ${role} ${tag}`,
      email: `e2e-optional-${role}-${tag}@example.test`,
      password: `E2e-${randomBytes(12).toString("base64url")}`,
      role,
    },
    { firstSignIn: false },
  );
}

async function acceptRules(page: Page) {
  await expect(
    page.getByRole("heading", { name: "Confidentiality at SAVE" }),
  ).toBeVisible();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Accept and continue" }).click();
  await page.waitForURL(/\/dashboard$/);
}

test("an administrator signs in with a password alone, and where it is mandatory the same session is stopped", async ({
  page,
}) => {
  const admin = await newStaff("admin");
  await signInWithPassword(page, admin);
  // Nothing opens before the rules are accepted.
  expect((await page.request.get("/admin/staff")).url()).toContain(
    "/staff-access",
  );
  await acceptRules(page);

  await page.goto("/admin/staff");
  await expect(
    page.getByText("Two-step sign-in is optional right now"),
  ).toBeVisible();
  const { applicationId } = loadRunState();
  expect(
    (await page.request.get(`/applications/${applicationId}`)).url(),
  ).toContain(`/applications/${applicationId}`);

  // Cookies ignore the port, so this is the same session.
  await page.goto(`${REQUIRED}/dashboard`);
  await expect(
    page.getByRole("heading", { name: "Set up two-step sign-in" }),
  ).toBeVisible();

  // Below the pages, a password alone still reads no other account.
  const session = await passwordOnlyClient(admin);
  const { data } = await session.from("profiles").select("id");
  expect(data).toEqual([{ id: admin.userId }]);
  for (const table of ["scores", "reviewer_notes", "donor_briefs"]) {
    const { data: rows } = await session.from(table).select("id");
    expect(rows ?? [], table).toHaveLength(0);
  }
});

test("a reviewer sets one up by choice, gives its code from then on, and can remove it", async ({
  page,
}) => {
  const reviewer = await newStaff("reviewer");
  await signInWithPassword(page, reviewer);
  await acceptRules(page);
  // The role is unchanged by any of this.
  await page.goto("/admin/staff");
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto("/dashboard/security");
  await expect(page.getByText("Setting one up is optional")).toBeVisible();
  await page.getByRole("button", { name: "Show the code to scan" }).click();
  const secret = (await page.locator("[data-setup-key]").innerText()).replace(
    /\s/g,
    "",
  );
  await page.getByLabel("6-digit code").fill(totpCode(secret));
  await page.getByRole("button", { name: "Turn it on" }).click();
  await expect(page.locator("[data-authenticators] li")).toHaveCount(1);

  await signOut(page);
  await signInWithPassword(page, reviewer);
  await expect(
    page.getByRole("heading", { name: "Enter your sign-in code" }),
  ).toBeVisible();
  const refused = await page.request.post("/api/brief/approve", { data: {} });
  expect(refused.status()).toBe(403);

  // A code works once: take the next one.
  await expect(async () => {
    await page.getByLabel("6-digit code").fill(totpCode(secret));
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.waitForURL(/\/dashboard$/, { timeout: 5_000 });
  }).toPass({ timeout: 60_000 });

  await page.goto("/dashboard/security");
  await page.getByRole("button", { name: "Remove My phone" }).click();
  await expect(page.locator("[data-authenticators] li")).toHaveCount(0);
  const { data: history } = await adminClient()
    .from("staff_audit_events")
    .select("action")
    .eq("subject_id", reviewer.userId!)
    .order("occurred_at");
  expect(history?.map((event) => event.action)).toEqual([
    "staff_confidentiality_acknowledged",
    "staff_mfa_enrolled",
    "staff_mfa_removed",
  ]);
});

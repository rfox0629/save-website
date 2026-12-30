import { randomBytes } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  adminClient,
  anonKey,
  passwordOnlyClient,
  supabaseUrl,
} from "./support/env";
import { loadRunState, type Identity } from "./support/identities";
import { emailedLinkFor, messagesFor } from "./support/mail";
import { createStaff } from "./support/staff";
import { staffPages, staffRoutes } from "./support/staff-routes";
import { totpCode } from "./support/totp";
import { giveCode, signIn, signInWithPassword } from "./support/ui";

/**
 * Stage 9 — staff accounts and two-step sign-in.
 *
 * An administrator invites a colleague, who chooses a password, sets up an
 * authenticator and accepts the confidentiality rules before anything opens.
 * A staff password on its own opens nothing, on the pages, the routes or the
 * database. Role changes, closed accounts and lost authenticators go through
 * the Staff page and stay on record.
 */
test.describe.configure({ mode: "serial" });

const { runId } = loadRunState();

function account(
  label: string,
  role: Identity["role"],
  displayName: string,
): Identity {
  return {
    displayName: `${displayName} ${runId}`,
    email: `e2e-${label}-${runId}@example.test`,
    password: `E2e-${randomBytes(12).toString("base64url")}`,
    role,
  };
}

const colleague = account("colleague", "reviewer", "E2E New Colleague");
const secondAdmin = account(
  "second-admin",
  "admin",
  "E2E Second Administrator",
);
const passwordOnly = account("password-only", "admin", "E2E Password Only");

async function freshPage(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

/** Adds an authenticator on whichever page shows the form. Returns its key. */
async function setUpAuthenticator(page: Page, name: string) {
  await page.getByLabel("Name this authenticator").fill(name);
  await page.getByRole("button", { name: "Show the code to scan" }).click();
  await expect(
    page.getByAltText("Code to scan with your authenticator app"),
  ).toBeVisible();
  const secret = (await page.locator("[data-setup-key]").innerText()).trim();
  await page.getByLabel("6-digit code").fill(totpCode(secret));
  await page.getByRole("button", { name: "Turn it on" }).click();
  return secret;
}

function accountCard(page: Page, identity: Identity) {
  return page
    .locator("div", {
      has: page.locator(`[data-staff-account="${identity.email}"]`),
    })
    .last();
}

async function changeAccount(
  page: Page,
  identity: Identity,
  option: string | RegExp,
  reason: string,
) {
  const card = accountCard(page, identity);
  const select = card.getByLabel("Change this account");
  const label = await select
    .locator("option")
    .filter({ hasText: option })
    .innerText();
  await select.selectOption({ label });
  const save = card.getByRole("button", { name: "Save the change" });
  await expect(save).toBeDisabled();
  await card.locator("textarea").fill(reason);
  await save.click();
  await expect(card.locator("textarea")).toHaveCount(0);
}

async function eventsAbout(userId: string) {
  const { data, error } = await adminClient()
    .from("staff_audit_events")
    .select("action, actor_name, reason, details")
    .eq("subject_id", userId)
    .order("occurred_at");
  expect(error).toBeNull();
  return data!;
}

test.beforeAll(async () => {
  await createStaff(secondAdmin);
  await createStaff(passwordOnly);
});

test("an invited colleague sees nothing until their sign-in is complete", async ({
  browser,
  page,
}) => {
  const state = loadRunState();
  await signIn(page, state.author, "/admin/staff");
  await page.getByLabel("Full name").fill(colleague.displayName);
  await page.getByLabel("Email").fill(colleague.email);
  await page.getByLabel("Role").selectOption("reviewer");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status")).toHaveText(
    `Invitation sent to ${colleague.email}.`,
  );
  await expect(accountCard(page, colleague)).toContainText("Invited");

  const invitee = await freshPage(browser);
  await invitee.page.goto(await emailedLinkFor(colleague.email, /invited/i));
  await expect(
    invitee.page.getByText(`Choose a password for ${colleague.email}`),
  ).toBeVisible();
  // The new session was in the address. It is gone, and nobody is signed in yet.
  expect(invitee.page.url()).toMatch(/\/welcome$/);
  expect(await invitee.context.cookies()).toHaveLength(0);

  await invitee.page
    .getByLabel("New password", { exact: true })
    .fill(colleague.password);
  await invitee.page
    .getByLabel("Confirm new password")
    .fill(colleague.password);
  await invitee.page
    .getByRole("button", { name: "Save password and continue" })
    .click();

  // Signed in, with a role, and still outside.
  await expect(
    invitee.page.getByRole("heading", { name: "Set up two-step sign-in" }),
  ).toBeVisible();
  const refused = await invitee.page.request.post("/api/brief", { data: {} });
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error).toContain("Set up two-step sign-in");

  // A wrong code changes nothing.
  await invitee.page
    .getByRole("button", { name: "Show the code to scan" })
    .click();
  await invitee.page.getByLabel("6-digit code").fill("000000");
  await invitee.page.getByRole("button", { name: "Turn it on" }).click();
  await expect(invitee.page.getByText("That code is not right.")).toBeVisible();
  const secret = (
    await invitee.page.locator("[data-setup-key]").innerText()
  ).trim();
  await invitee.page.getByLabel("6-digit code").fill(totpCode(secret));
  await invitee.page.getByRole("button", { name: "Turn it on" }).click();
  colleague.totpSecret = secret;

  await expect(
    invitee.page.getByRole("heading", { name: "Confidentiality at SAVE" }),
  ).toBeVisible();
  const stillRefused = await invitee.page.request.post("/api/brief", {
    data: {},
  });
  expect(stillRefused.status()).toBe(403);
  const accept = invitee.page.getByRole("button", {
    name: "Accept and continue",
  });
  await expect(accept).toBeDisabled();
  await invitee.page.getByLabel(/I have read these rules/).check();
  await accept.click();
  await expect(invitee.page).toHaveURL(/\/dashboard$/);
  await expect(
    invitee.page.getByText("Add a second authenticator"),
  ).toBeVisible();

  const { data: profile } = await adminClient()
    .from("profiles")
    .select("id, role, display_name, invited_by, confidentiality_version")
    .eq("display_name", colleague.displayName)
    .single();
  expect(profile).toMatchObject({
    confidentiality_version: "2026-12",
    invited_by: state.author.userId,
    role: "reviewer",
  });
  colleague.userId = profile!.id;
  expect(
    (await eventsAbout(colleague.userId!)).map((event) => [
      event.action,
      event.actor_name,
    ]),
  ).toEqual([
    ["staff_invited", state.author.displayName],
    ["staff_mfa_enrolled", colleague.displayName],
    ["staff_confidentiality_acknowledged", colleague.displayName],
  ]);

  // The link works once.
  const reused = await freshPage(browser);
  await reused.page.goto(
    "/welcome#error=access_denied&error_code=otp_expired&error_description=expired",
  );
  await expect(
    reused.page.getByRole("link", { name: "Get a new link" }),
  ).toBeVisible();
  await reused.context.close();

  // A second authenticator, then the first one goes.
  await invitee.page
    .getByRole("link", { name: "Add one on another device" })
    .click();
  await setUpAuthenticator(invitee.page, "Backup device");
  const list = invitee.page.locator("[data-authenticators]");
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await invitee.page
    .getByRole("button", { name: "Remove Backup device" })
    .click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(
    invitee.page.getByRole("button", { name: /^Remove/ }),
  ).toHaveCount(0);
  await invitee.context.close();
});

test("an address with a SAVE account is not invited again", async ({
  page,
}) => {
  const state = loadRunState();
  const { userId } = state.ministry;
  const profile = async () =>
    (
      await adminClient()
        .from("profiles")
        .select("organization_id, role")
        .eq("id", userId!)
        .single()
    ).data;
  const before = await profile();
  const emails = (await messagesFor(state.ministry.email)).length;

  await signIn(page, state.author, "/admin/staff");
  await page.getByLabel("Full name").fill("E2E Someone Else");
  await page.getByLabel("Email").fill(state.ministry.email);
  await page.getByLabel("Role").selectOption("admin");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(
    page.getByText("That address already has a SAVE account"),
  ).toBeVisible();
  expect(await profile()).toEqual(before);
  expect(await messagesFor(state.ministry.email)).toHaveLength(emails);
});

test("a staff password alone opens no page, no route and no record", async ({
  page,
}) => {
  const state = loadRunState();
  const { applicationId, organizationId } = state;
  await signInWithPassword(page, passwordOnly, "/dashboard");
  await expect(
    page.getByRole("heading", { name: "Enter your sign-in code" }),
  ).toBeVisible();

  for (const path of staffPages(applicationId!)) {
    const body = await (await page.request.get(path)).text();
    expect(body, path).not.toContain(state.ministry.organizationName);
    await page.goto(path);
    await expect(page, path).toHaveURL(
      `/staff-access?next=${encodeURIComponent(path)}`,
    );
  }

  // Not the donor library either, which staff can otherwise look at.
  await page.context().addCookies([
    {
      name: "save_view_mode",
      url: new URL(page.url()).origin,
      value: "donor",
    },
  ]);
  await page.goto("/donors");
  await expect(page).toHaveURL(/\/staff-access/);

  const routes = staffRoutes(applicationId!, organizationId!);
  expect(routes.length).toBeGreaterThan(20);
  for (const { method, url } of routes) {
    const response = await page.request.fetch(url, {
      data: method === "GET" ? undefined : {},
      maxRedirects: 0,
      method,
    });
    expect(response.status(), `${method} ${url}`).toBe(403);
    expect((await response.json()).error, url).toContain("sign-in code");
  }

  const session = await passwordOnlyClient(passwordOnly);
  for (const table of [
    "applications",
    "documents",
    "donor_briefs",
    "external_checks",
    "inquiry_responses",
    "organizations",
    "reviewer_notes",
    "risk_flags",
    "scores",
    "staff_audit_events",
    "vetting_responses",
  ]) {
    const { data } = await session.from(table).select("*").limit(1);
    expect(data ?? [], table).toHaveLength(0);
  }
  const { data: files } = await session.storage
    .from("ministry-documents")
    .list(organizationId!);
  expect(files ?? []).toHaveLength(0);

  // Nor can it give itself a new authenticator or a new password.
  const enrol = await session.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: "E2E thief",
  });
  expect(enrol.error?.code).toBe("insufficient_aal");
  const password = await session.auth.updateUser({ password: "E2e-stolen-1" });
  expect(password.error?.code).toBe("insufficient_aal");

  // The code opens the page that was asked for.
  await page.goto(`/applications/${applicationId}/brief`);
  await giveCode(page, passwordOnly.totpSecret!);
  await expect(page).toHaveURL(`/applications/${applicationId}/brief`);
});

test("a reset email does not get round the code", async ({ browser }) => {
  const { context, page } = await freshPage(browser);
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(passwordOnly.email);
  await page.getByRole("button", { name: "Email me a reset link" }).click();
  await expect(page.getByRole("status")).toBeVisible();
  await page.goto(await emailedLinkFor(passwordOnly.email, /reset/i));
  await expect(
    page.getByRole("heading", { name: "Enter your sign-in code" }),
  ).toBeVisible();
  await giveCode(page, passwordOnly.totpSecret!);
  await expect(page).toHaveURL(/\/reset-password$/);

  passwordOnly.password = `E2e-${randomBytes(12).toString("base64url")}`;
  await page
    .getByLabel("New password", { exact: true })
    .fill(passwordOnly.password);
  await page.getByLabel("Confirm new password").fill(passwordOnly.password);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await context.close();
});

test("a lost authenticator is reset by two administrators", async ({
  browser,
  page,
}) => {
  const state = loadRunState();
  const lost = await freshPage(browser);
  await signIn(lost.page, colleague, "/dashboard");

  await signIn(page, state.author, "/admin/staff");
  await changeAccount(
    page,
    colleague,
    /Reset a lost authenticator/,
    "E2E fixture: called them on the number on file",
  );
  await expect(accountCard(page, colleague)).toContainText(
    "Another administrator has to confirm it",
  );
  // Whoever asked cannot confirm it, whatever the page offers.
  const own = await page.request.post(`/api/staff/${colleague.userId}`, {
    data: { change: "staff_mfa_reset" },
  });
  expect(own.status()).toBe(403);
  await lost.page.goto("/dashboard");
  await expect(lost.page).toHaveURL(/\/dashboard$/);

  const second = await freshPage(browser);
  await signIn(second.page, secondAdmin, "/admin/staff");
  const card = accountCard(second.page, colleague);
  await expect(card).toContainText(
    `${state.author.displayName} asked to reset this person's authenticators: “E2E fixture: called them on the number on file”`,
  );
  await card.getByRole("button", { name: "Confirm the reset" }).click();
  await expect(card).toContainText("0 authenticators");
  await second.context.close();

  // Signed out everywhere, and the old key is worth nothing.
  await lost.page.goto("/dashboard");
  await expect(lost.page).toHaveURL(/\/login/);
  await signInWithPassword(lost.page, colleague, "/dashboard");
  await expect(
    lost.page.getByRole("heading", { name: "Set up two-step sign-in" }),
  ).toBeVisible();
  colleague.totpSecret = await setUpAuthenticator(lost.page, "New phone");
  await expect(lost.page).toHaveURL(/\/dashboard$/);
  await lost.context.close();
});

test("role changes and closed accounts take effect at once, on record", async ({
  browser,
  page,
}) => {
  const state = loadRunState();
  const theirs = await freshPage(browser);
  await signIn(theirs.page, colleague, "/dashboard");

  // Nobody but an administrator, and nobody on themselves.
  const byReviewer = await theirs.page.request.post(
    `/api/staff/${colleague.userId}`,
    {
      data: {
        change: "staff_role_changed",
        reason: "E2E fixture: a promotion",
        role: "admin",
      },
    },
  );
  expect(byReviewer.status()).toBe(403);
  await theirs.page.goto("/admin/staff");
  await expect(theirs.page).toHaveURL(/\/dashboard$/);

  await signIn(page, state.author, "/admin/staff");
  await expect(accountCard(page, state.author)).toContainText("This is you.");
  const onSelf = await page.request.post(`/api/staff/${state.author.userId}`, {
    data: { change: "staff_deactivated", reason: "E2E fixture: closing mine" },
  });
  expect(onSelf.status()).toBe(403);

  await changeAccount(
    page,
    colleague,
    "Make them an administrator",
    "E2E fixture: takes over as assessment lead",
  );
  await expect(accountCard(page, colleague)).toContainText("Administrator");
  await theirs.page.goto("/dashboard");
  await expect(theirs.page).toHaveURL(/\/login/);
  await signIn(theirs.page, colleague, "/admin/staff");
  await expect(theirs.page).toHaveURL(/\/admin\/staff$/);

  await changeAccount(
    page,
    colleague,
    /^Deactivate the account/,
    "E2E fixture: has left SAVE",
  );
  await expect(accountCard(page, colleague)).toContainText("Deactivated");
  const after = await theirs.page.request.post("/api/brief", { data: {} });
  expect(after.status()).toBe(401);
  await theirs.page.context().clearCookies();
  await signInWithPassword(theirs.page, colleague, "/dashboard");
  await expect(
    theirs.page.getByRole("heading", { name: "SAVE access closed" }),
  ).toBeVisible();
  await theirs.context.close();

  const history = page.locator("table").last();
  await expect(history).toContainText("E2E fixture: has left SAVE");
  expect(
    (await eventsAbout(colleague.userId!))
      .filter((event) => event.reason)
      .map((event) => [event.action, event.actor_name, event.reason]),
  ).toEqual([
    [
      "staff_mfa_reset_requested",
      state.author.displayName,
      "E2E fixture: called them on the number on file",
    ],
    [
      "staff_role_changed",
      state.author.displayName,
      "E2E fixture: takes over as assessment lead",
    ],
    [
      "staff_deactivated",
      state.author.displayName,
      "E2E fixture: has left SAVE",
    ],
  ]);
});

test("a sign-in link never creates an account, and never says whether one exists", async ({
  page,
}) => {
  const stranger = `e2e-stranger-${runId}@example.test`;

  for (const email of [stranger, loadRunState().donor.email]) {
    await page.goto("/login");
    await page.locator("#magic-email").fill(email);
    await page.getByRole("button", { name: "Email me a magic link" }).click();
    await expect(
      page.getByText(
        "If an account uses that email, a sign-in link is on its way.",
      ),
    ).toBeVisible();
  }

  expect(await messagesFor(stranger)).toHaveLength(0);
  const { error } = await createClient(supabaseUrl(), anonKey(), {
    auth: { persistSession: false },
  }).auth.signInWithOtp({
    email: stranger,
    options: { shouldCreateUser: false },
  });
  expect(error?.code).toBe("otp_disabled");
});

test("an approved donor's invitation leads to the library", async ({
  browser,
  page,
}) => {
  const donor = account("invited-donor", "donor", "E2E Invited Donor");
  const admin = adminClient();
  const { error } = await admin.from("donor_requests").insert({
    email: donor.email,
    full_name: donor.displayName,
    giving_focus: "E2E fixture: missions in East Africa.",
    referral_source: "Other",
  });
  expect(error).toBeNull();

  await signIn(page, loadRunState().author, "/admin/donor-requests");
  await page
    .getByRole("row", { name: new RegExp(donor.email) })
    .getByRole("button", { name: /approve/i })
    .click();

  const invitee = await freshPage(browser);
  await invitee.page.goto(await emailedLinkFor(donor.email, /invited/i));
  await invitee.page
    .getByLabel("New password", { exact: true })
    .fill(donor.password);
  await invitee.page.getByLabel("Confirm new password").fill(donor.password);
  await invitee.page
    .getByRole("button", { name: "Save password and continue" })
    .click();
  // Donors are asked for nothing more.
  await expect(invitee.page).toHaveURL(/\/donors$/);
  await invitee.context.close();
});

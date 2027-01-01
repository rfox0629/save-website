import { randomBytes } from "node:crypto";

import { expect, test, type BrowserContext } from "@playwright/test";

import { NO_CONFLICT, openProposal } from "./support/brief";
import { adminClient, signedInClient } from "./support/env";
import {
  loadRunState,
  type Identity,
  type RunState,
} from "./support/identities";
import { createStaff } from "./support/staff";
import { declareNoConflict, signIn } from "./support/ui";

/**
 * Stage 14 — SAVE declines an application without a Brief (USA-387): one
 * person proposes it, a second approves it, and only the ministry is told.
 * Every rule and role is covered in
 * supabase/tests/decline-with-two-people.test.sql.
 */
test.describe.configure({ mode: "serial" });

const FIRST_WORDING = "E2E fixture: SAVE could not finish its work.";
const REASONS =
  "E2E fixture: SAVE could not confirm who oversees the ministry's accounts.";
const SENT_BACK = "E2E fixture: name what could not be confirmed.";

let state: RunState;
let applicationId: string;
let ministryName: string;
let colleague: Identity;
let lead: BrowserContext;
let reviewer: BrowserContext;
let other: BrowserContext;
let ministry: BrowserContext;
let donor: BrowserContext;
let anyone: BrowserContext;

/** A ministry whose Complete Application is in, and nobody has assessed yet. */
async function createCompleteApplication() {
  const admin = adminClient();
  const tag = randomBytes(4).toString("hex");
  const identity: Identity = {
    displayName: "E2E Harbor Ministry",
    email: `e2e-harbor-${tag}@example.test`,
    password: `E2e-${randomBytes(12).toString("base64url")}`,
    role: "ministry",
  };
  ministryName = `E2E Harbor Ministry ${tag}`;
  const { data: user } = await admin.auth.admin.createUser({
    email: identity.email,
    email_confirm: true,
    password: identity.password,
  });
  const { data: organization } = await admin
    .from("organizations")
    .insert({ legal_name: ministryName })
    .select("id")
    .single();
  await admin.from("profiles").insert({
    id: user.user!.id,
    organization_id: organization!.id,
    role: "ministry",
  });
  const { data: application } = await admin
    .from("applications")
    .insert({ organization_id: organization!.id, status: "under_review" })
    .select("id")
    .single();
  applicationId = application!.id;
  const submitted = {
    application_id: applicationId,
    submitted_at: new Date().toISOString(),
  };
  for (const table of ["inquiry_responses", "vetting_responses"]) {
    const { error } = await admin.from(table).insert(submitted);
    expect(error, table).toBeNull();
  }

  return identity;
}

test.beforeAll(async ({ browser }) => {
  state = loadRunState();
  const identity = await createCompleteApplication();
  colleague = await createStaff({
    displayName: "E2E Third Reviewer",
    email: `e2e-third-${randomBytes(4).toString("hex")}@example.test`,
    password: `E2e-${randomBytes(12).toString("base64url")}`,
    role: "reviewer",
  });
  const open = async (who: Identity, path: string) => {
    const context = await browser.newContext();
    await signIn(await context.newPage(), who, path);
    return context;
  };
  lead = await open(state.author, "/dashboard");
  reviewer = await open(state.reviewer, "/dashboard");
  other = await open(colleague, "/dashboard");
  ministry = await open(identity, "/portal");
  donor = await open(state.donor, "/donors");
  anyone = await browser.newContext();
});

test.afterAll(async () => {
  await Promise.all(
    [lead, reviewer, other, ministry, donor, anyone].map((context) =>
      context?.close(),
    ),
  );
});

const staffPath = () => `/applications/${applicationId}`;

const answer = (who: BrowserContext, data: Record<string, unknown>) =>
  who.request.post(`/api/applications/${applicationId}/decline`, { data });

async function propose(reasons: string) {
  const page = await reviewer.newPage();
  await page.goto(staffPath());
  const panel = page.locator("#decision");
  await panel.getByText("Decline this application instead").click();
  await expect(panel).toContainText("This is not a Not Recommended result");
  const button = panel.getByRole("button", { name: "Propose declining" });
  await panel.getByLabel("Reasons for the ministry").fill(reasons);
  await expect(button).toBeDisabled();
  await declareNoConflict(panel, "assessment_lead");
  await button.click();
  await expect(
    panel.getByText("Proposed: decline this application"),
  ).toBeVisible({ timeout: 20_000 });
  return { page, panel };
}

/** The ministry's own page, as its browser receives it. */
async function expectNothingToldYet() {
  const html = await (await ministry.request.get("/portal")).text();
  expect(html).toContain("Assessment in progress");
  const around = [...html.matchAll(/.{0,80}decline.{0,80}/gi)].map(String);
  expect(around).toEqual([]);
  for (const secret of [FIRST_WORDING, REASONS, SENT_BACK]) {
    expect(html.includes(secret), secret).toBe(false);
  }
}

test("a proposal decides nothing, and its author cannot approve it", async () => {
  const { page, panel } = await propose(FIRST_WORDING);
  await expect(
    panel.getByRole("button", { name: "Withdraw proposal" }),
  ).toBeVisible();
  await expect(panel.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await page.close();
  await expectNothingToldYet();

  const proposal = (await openProposal(applicationId))!;
  const approval = {
    action: "approve",
    declaration: NO_CONFLICT,
    proposal_id: proposal.id,
  };
  const own = await answer(reviewer, approval);
  expect(own.status()).toBe(403);
  expect((await own.json()).error).toContain("You proposed this decline");

  // Two reviewers are not enough, and the page says so before they try.
  const third = await other.newPage();
  await third.goto(staffPath());
  await expect(
    third.getByText("An administrator has to approve this"),
  ).toBeVisible();
  await third.close();
  const two = await answer(other, approval);
  expect(two.status()).toBe(403);
  expect((await two.json()).error).toContain("administrator");

  for (const who of [ministry, donor, anyone]) {
    for (const action of ["propose", "approve", "send_back", "withdraw"]) {
      const response = await answer(who, {
        ...approval,
        action,
        note: SENT_BACK,
        reasons: REASONS,
      });
      expect([401, 403], action).toContain(response.status());
    }
  }

  // Whoever has a tie is refused, and it is recorded.
  const tied = await answer(other, {
    ...approval,
    declaration: {
      has_disqualifying_conflict: true,
      relationships: "E2E fixture: my cousin leads it.",
    },
  });
  expect(tied.status()).toBe(403);
  const session = await signedInClient(colleague);
  const { data: readable } = await session
    .from("vetting_responses")
    .select("id")
    .eq("application_id", applicationId);
  expect(readable ?? []).toEqual([]);

  const { data: application } = await adminClient()
    .from("applications")
    .select("status, decision, decision_notes")
    .eq("id", applicationId)
    .single();
  expect(application).toEqual({
    decision: null,
    decision_notes: null,
    status: "under_review",
  });
});

test("the second person sends it back, with why, and the ministry never knows", async () => {
  const page = await lead.newPage();
  await page.goto("/dashboard");
  await expect(
    page.getByRole("row").filter({ hasText: ministryName }),
  ).toContainText("Decline proposed");

  await page.goto(staffPath());
  const panel = page.locator("#decision");
  await expect(panel).toContainText(FIRST_WORDING);
  await expect(panel).toContainText(state.reviewer.displayName);
  await declareNoConflict(panel, "second_reviewer");
  const sendBack = panel.getByRole("button", { name: "Send back" });
  await expect(sendBack).toBeDisabled();
  await panel.getByLabel("Or say why you are sending it back").fill(SENT_BACK);
  await sendBack.click();
  await expect(panel.getByText("Decline this application instead")).toBeVisible(
    { timeout: 20_000 },
  );
  await expect(page.locator("#history")).toContainText(SENT_BACK);
  await page.close();
  await expectNothingToldYet();
});

test("a proposal is not approved once the application has changed", async () => {
  await (await propose(REASONS)).page.close();
  const proposal = (await openProposal(applicationId))!;
  const { error } = await adminClient()
    .from("documents")
    .insert({
      application_id: applicationId,
      document_type: "budget",
      file_name: "E2E later budget.pdf",
      storage_path: `e2e/${applicationId}/later.pdf`,
    });
  expect(error).toBeNull();

  const approved = await answer(lead, {
    action: "approve",
    declaration: NO_CONFLICT,
    proposal_id: proposal.id,
  });
  expect(approved.status()).toBe(409);
  expect((await approved.json()).error).toContain("changed after");

  // The reasons are kept, to read again and propose again.
  const page = await reviewer.newPage();
  await page.goto(staffPath());
  const panel = page.locator("#decision");
  await expect(panel.getByText("This can no longer be approved")).toBeVisible();
  await expect(panel.getByLabel("Reasons for the ministry")).toHaveValue(
    REASONS,
  );
  // On a phone too.
  await page.setViewportSize({ height: 839, width: 412 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await panel.screenshot({ path: "test-results/screens/decline-phone.png" });
  await declareNoConflict(panel, "assessment_lead");
  await panel.getByRole("button", { name: "Propose declining" }).click();
  await expect(panel.getByText("This can no longer be approved")).toHaveCount(
    0,
    { timeout: 20_000 },
  );
  await page.close();
});

test("the second person's approval declines it, and tells only the ministry", async () => {
  const page = await lead.newPage();
  await page.goto(staffPath());
  const panel = page.locator("#decision");
  const approve = panel.getByRole("button", {
    name: "Approve and decline the application",
  });
  await expect(approve).toBeDisabled();
  await panel.screenshot({ path: "test-results/screens/decline-review.png" });
  await declareNoConflict(panel, "second_reviewer");
  await approve.click();
  await expect(
    panel.getByText("SAVE decision recorded: Application declined"),
  ).toBeVisible({ timeout: 20_000 });
  await expect(panel).toContainText(
    `Proposed by ${state.reviewer.displayName}, approved by ${state.author.email}`,
  );
  await expect(
    page.getByRole("link", { name: "write to the ministry" }),
  ).toBeVisible();
  const history = page.locator("#history");
  for (const entry of [
    "Proposed: decline the application",
    "Proposed decline sent back",
    "Formal decision recorded",
  ]) {
    await expect(history.getByText(entry).first()).toBeVisible();
  }
  await page.close();

  const admin = adminClient();
  const { data: briefs } = await admin
    .from("donor_briefs")
    .select("id")
    .eq("application_id", applicationId);
  expect(briefs).toEqual([]);

  const portal = await ministry.newPage();
  await portal.goto("/portal");
  await expect(portal.getByText("Application declined").first()).toBeVisible();
  await expect(portal.getByText(REASONS)).toBeVisible();
  await expect(
    portal.getByText(/it is not a Not Recommended rating/),
  ).toBeVisible();
  const html = await (await ministry.request.get("/portal")).text();
  for (const secret of [
    FIRST_WORDING,
    SENT_BACK,
    state.reviewer.displayName,
    state.author.email,
  ]) {
    expect(html.includes(secret), secret).toBe(false);
  }
  await portal.close();

  for (const [who, path] of [
    [donor, "/donors"],
    [anyone, "/donors"],
    [anyone, "/"],
  ] as const) {
    const text = await (await who.request.get(path)).text();
    for (const secret of [REASONS, ministryName]) {
      expect(text.includes(secret), `${path}: ${secret}`).toBe(false);
    }
  }
});

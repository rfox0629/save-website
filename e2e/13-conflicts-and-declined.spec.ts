import { randomBytes } from "node:crypto";

import { expect, test, type BrowserContext } from "@playwright/test";

import {
  approvalRequest,
  approveAndPublish,
  declineWithTwoPeople,
  NO_CONFLICT,
  publicationRequest,
  publicBriefPaths,
  storedBrief,
} from "./support/brief";
import { adminClient, signedInClient } from "./support/env";
import {
  loadRunState,
  type Identity,
  type RunState,
} from "./support/identities";
import { createStaff } from "./support/staff";
import { signIn } from "./support/ui";

/**
 * Stage 13 — a declared conflict of interest closes the assessment to that
 * person, and a declined application has no Brief (USA-378).
 *
 * Pages are read as the browser receives them, and the database is asked
 * directly with each person's own session. Every table and role is covered in
 * supabase/tests/conflict-access.test.sql.
 */
test.describe.configure({ mode: "serial" });

const NOTE = "E2E fixture: a private deliberation about the ministry.";
const TIE = "E2E fixture: I founded this ministry.";
const DECLINED_BECAUSE =
  "E2E fixture: SAVE could not verify who controls the ministry's accounts.";

let state: RunState;
let applicationId: string;
let slug: string;
let conflicted: Identity;
let lead: BrowserContext;
let reviewer: BrowserContext;
let tied: BrowserContext;
let ministry: BrowserContext;
let donor: BrowserContext;
let anyone: BrowserContext;

test.beforeAll(async ({ browser }) => {
  state = loadRunState();
  applicationId = state.applicationId!;
  slug = state.briefSlug!;
  const staff = (label: string, role: "admin" | "reviewer") =>
    createStaff({
      displayName: `E2E ${label}`,
      email: `e2e-${label}-${randomBytes(4).toString("hex")}@example.test`,
      password: `E2e-${randomBytes(12).toString("base64url")}`,
      role,
    });
  const independent = await staff("independent", "reviewer");
  conflicted = await staff("tied-admin", "admin");

  const open = async (identity: Identity, path: string) => {
    const context = await browser.newContext();
    await signIn(await context.newPage(), identity, path);
    return context;
  };
  lead = await open(state.author, "/dashboard");
  reviewer = await open(independent, "/dashboard");
  tied = await open(conflicted, "/dashboard");
  ministry = await open(state.ministry, "/portal");
  donor = await open(state.donor, "/donors");
  anyone = await browser.newContext();
});

test.afterAll(async () => {
  await Promise.all(
    [lead, reviewer, tied, ministry, donor, anyone].map((context) =>
      context?.close(),
    ),
  );
});

const staffPath = (path = "") => `/applications/${applicationId}${path}`;
const staffApi = (path: string) => `/api/applications/${applicationId}/${path}`;

const decide = async (decision: "approved" | "declined", notes: string) =>
  lead.request.post(staffApi("decision"), {
    data: {
      approved_at: (await storedBrief(applicationId))?.approved_at,
      decision,
      declaration: NO_CONFLICT,
      notes,
    },
  });

/** A new independent approval, which a new decision has to rest on. */
async function approveAgain() {
  const withdrawn = await reviewer.request.post("/api/brief/approve", {
    data: { application_id: applicationId, approve: false },
  });
  expect(withdrawn.status(), await withdrawn.text()).toBe(200);
  const approved = await reviewer.request.post("/api/brief/approve", {
    data: await approvalRequest(applicationId),
  });
  expect(approved.status(), await approved.text()).toBe(200);
}

/** Who can read the Brief now: 200 or 404 for each of them. */
async function expectReadable(status: 200 | 404) {
  for (const path of publicBriefPaths(slug)) {
    expect((await anyone.request.get(path)).status(), path).toBe(status);
  }
  expect((await donor.request.get(`/donors/${slug}`)).status()).toBe(status);
  const library = await (await donor.request.get("/donors")).text();
  expect(library.includes(slug), "the donor library").toBe(status === 200);
}

test("staff who declare a conflict lose the whole assessment, and nobody else does", async () => {
  const admin = adminClient();
  if (!(await storedBrief(applicationId))?.published) {
    await approveAndPublish(applicationId, {
      lead: lead.request,
      reviewer: reviewer.request,
    });
  }
  const noted = await reviewer.request.post(staffApi("notes"), {
    data: { note: NOTE },
  });
  expect(noted.status()).toBe(200);
  const { data: document } = await admin
    .from("documents")
    .select("id, file_name")
    .eq("application_id", applicationId)
    .limit(1)
    .single();
  const { headline } = (await storedBrief(applicationId))!;
  const secrets = [NOTE, document!.file_name, headline!];
  const tables = [
    "inquiry_responses",
    "vetting_responses",
    "documents",
    "reviewer_notes",
    "scores",
    "donor_briefs",
  ];
  const session = await signedInClient(conflicted);
  /** Tables this person's own session still reads something of. */
  const readable = async () => {
    const found = await Promise.all(
      tables.map(async (table) => {
        const { data } = await session
          .from(table)
          .select("id")
          .eq("application_id", applicationId);
        return data?.length ? [table] : [];
      }),
    );
    return found.flat();
  };

  // Before declaring, they work like any administrator.
  const before = await (await tied.request.get(staffPath())).text();
  for (const secret of secrets.slice(0, 2)) {
    expect(before).toContain(secret);
  }
  expect((await readable()).length).toBeGreaterThan(0);

  // They declare from the workspace, before acting on anything.
  const page = await tied.newPage();
  await page.goto(staffPath());
  await page.getByText("Declare a conflict of interest").click();
  const declare = page.getByRole("button", {
    name: "Declare conflict and step aside",
  });
  await expect(declare).toBeDisabled();
  await page.getByLabel("Your relationship with this ministry").fill(TIE);
  await declare.click();
  await expect(page.getByText("This assessment is closed to you")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page).toHaveURL(new RegExp(`${staffPath("/conflict")}$`));

  // Every page of it now answers with that notice, and carries none of it.
  for (const path of [
    "",
    "/brief",
    "/brief/review",
    "/brief/export",
    "/voice-alignment",
  ]) {
    const html = await (await tied.request.get(staffPath(path))).text();
    for (const secret of secrets) {
      expect(html.includes(secret), `${path}: ${secret}`).toBe(false);
    }
    await page.goto(staffPath(path));
    await expect(
      page.getByText("This assessment is closed to you"),
    ).toBeVisible();
  }
  await page.goto("/dashboard");
  const row = page
    .getByRole("row")
    .filter({ hasText: state.ministry.organizationName });
  await expect(row).toContainText("Conflict declared");
  const compare = await tied.request.get("/applications/compare");
  expect(await compare.text()).not.toContain(applicationId);

  // No route gives it, and none takes anything from them.
  const file = await tied.request.get(
    staffApi(`documents/${document!.id}/open`),
    { maxRedirects: 0 },
  );
  expect(file.status()).toBe(403);
  const refused = await tied.request.post("/api/brief", {
    data: {
      action: "save",
      application_id: applicationId,
      declaration: NO_CONFLICT,
      expected: { headline: "E2E: stale" },
      wording: { headline: "E2E: mine" },
    },
  });
  const answer = await refused.text();
  expect(answer.includes(headline!), "the Brief's wording").toBe(false);
  expect([400, 403]).toContain(refused.status());
  expect((await tied.request.post(staffApi("ai-summary"))).status()).toBe(403);
  expect(await readable()).toEqual([]);

  // Colleagues keep it, and see who stepped aside. What the tie is stays on
  // record, not on the page.
  const colleague = await (await reviewer.request.get(staffPath())).text();
  for (const text of [
    ...secrets.slice(0, 2),
    "Conflict of interest declared",
    conflicted.displayName,
  ]) {
    expect(colleague).toContain(text);
  }
  const { data: declared } = await admin
    .from("assessment_declarations")
    .select("role, stage, relationships")
    .eq("declarant_id", conflicted.userId!)
    .eq("application_id", applicationId);
  expect(declared).toEqual([
    { relationships: TIE, role: "staff_member", stage: "stepping_aside" },
  ]);

  // Another ministry's assessment stays open to them.
  const other = await tied.request.get(
    `/applications/${state.otherMinistry.applicationId}`,
  );
  expect(await other.text()).not.toContain("This assessment is closed to you");

  // They can still hand it over, and see no more for it.
  await page.goto(staffPath("/conflict"));
  await expect(
    page.getByRole("button", { name: "Withdraw approval" }),
  ).toBeVisible();
  const assigned = await tied.request.post(staffApi("assign-reviewer"), {
    data: { reviewer_id: state.author.userId },
  });
  expect(assigned.status(), await assigned.text()).toBe(200);
  await page.close();
});

test("someone tied to a ministry still uses its portal through the ministry's account", async () => {
  // The same person can hold both accounts. The staff one is closed to this
  // assessment; the ministry's own is not affected by what staff declare.
  for (const path of ["/portal", "/portal/documents"]) {
    const response = await ministry.request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
  }
  const session = await signedInClient(state.ministry);
  for (const table of ["inquiry_responses", "vetting_responses", "documents"]) {
    const { data, error } = await session
      .from(table)
      .select("id")
      .eq("application_id", applicationId);
    expect(error, table).toBeNull();
    expect(data!.length, table).toBeGreaterThan(0);
  }

  // Neither a ministry nor a donor declares, or reads who did.
  for (const context of [ministry, donor, anyone]) {
    const response = await context.request.post(staffApi("conflict"), {
      data: { relationships: TIE },
    });
    expect([401, 403]).toContain(response.status());
  }
  expect(await (await ministry.request.get("/portal")).text()).not.toContain(
    TIE,
  );
});

test("a declined application takes its Brief down, and tells only the ministry why", async () => {
  const people = { lead: lead.request, reviewer: reviewer.request };
  await approveAgain();
  const completed = await decide("approved", "E2E fixture: completed.");
  expect(completed.status(), await completed.text()).toBe(200);
  await approveAndPublish(applicationId, people);
  await expectReadable(200);
  await approveAgain();
  await approveAndPublish(applicationId, people);
  const published = (await storedBrief(applicationId))!;

  // Not on one administrator's word, whatever Brief is approved.
  const alone = await decide("declined", DECLINED_BECAUSE);
  expect(alone.status()).toBe(400);
  expect((await alone.json()).error).toContain("takes two people");
  await expectReadable(200);

  const reopen = async () => {
    const response = await reviewer.request.post(staffApi("evidence"), {
      data: { open: true, reason: "E2E fixture: new evidence has arrived." },
    });
    expect(response.status(), await response.text()).toBe(200);
  };
  await reopen();
  await declineWithTwoPeople(applicationId, DECLINED_BECAUSE, people);
  await expectReadable(404);

  // What was assessed, approved and published stays on record.
  const kept = (await storedBrief(applicationId))!;
  expect(kept).toMatchObject({
    headline: published.headline,
    published: false,
    recommendation_level: published.recommendation_level,
  });
  expect(kept.versions).toEqual(expect.arrayContaining(published.versions));
  const { data: events } = await adminClient()
    .from("brief_approval_events")
    .select("event, version_id")
    .eq("application_id", applicationId)
    .order("created_at", { ascending: false })
    .limit(2);
  expect(events).toEqual([
    { event: "withdrawn", version_id: published.approved_version_id },
    { event: "published", version_id: published.approved_version_id },
  ]);

  // The ministry reads why, in its portal, and that it is not a rating.
  const portal = await ministry.newPage();
  await portal.goto("/portal");
  await expect(portal.getByText("Application declined").first()).toBeVisible();
  await expect(portal.getByText(DECLINED_BECAUSE)).toBeVisible();
  await expect(
    portal.getByText(/it is not a Not Recommended rating/),
  ).toBeVisible();
  await portal.close();

  // Nobody else does, and the message staff send says nothing of it.
  for (const [context, path] of [
    [donor, "/donors"],
    [donor, `/donors/${slug}`],
    [anyone, `/brief/${slug}`],
  ] as const) {
    const html = await (await context.request.get(path)).text();
    expect(html.includes(DECLINED_BECAUSE), path).toBe(false);
  }
  const page = await lead.newPage();
  await page.goto(staffPath());
  await expect(
    page.getByText("SAVE decision recorded: Application declined"),
  ).toBeVisible();
  const email = decodeURIComponent(
    (await page
      .getByRole("link", { name: "write to the ministry" })
      .getAttribute("href"))!,
  );
  expect(email).toContain(`mailto:${state.ministry.email}?`);
  expect(email).not.toMatch(/declin/i);

  // Reassessed, approved again and completed, it can be published again.
  await reopen();
  const approved = await reviewer.request.post("/api/brief/approve", {
    data: await approvalRequest(applicationId),
  });
  expect(approved.status(), await approved.text()).toBe(200);
  // Approved again is not enough: the decision to decline still stands.
  const again = await lead.request.post("/api/brief", {
    data: await publicationRequest(applicationId),
  });
  expect(again.status()).toBe(400);
  expect((await again.json()).error).toContain("declined");
  await page.reload();
  const panel = page.locator("#decision");
  await expect(
    panel.getByText("New SAVE decision: Assessment completed"),
  ).toBeVisible();
  await expect(panel).toContainText("Not Recommended included");
  await expect(
    panel.getByText("Decline this application instead"),
  ).toBeVisible();
  await page.close();
  const later = await decide("approved", "E2E fixture: completed later.");
  expect(later.status(), await later.text()).toBe(200);
  await approveAndPublish(applicationId, people);
  await expectReadable(200);
});

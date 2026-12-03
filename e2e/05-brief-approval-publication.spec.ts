import { expect, test, type Page } from "@playwright/test";

import { adminClient } from "./support/env";
import { loadRunState, updateRunState } from "./support/identities";
import { signIn, signOut } from "./support/ui";

/**
 * Stage 5 — the SAVE Brief: authored by one person, independently approved by
 * another, a formal decision, publication, and what donors and the public then
 * see. The author can never approve their own brief, and any material edit
 * after approval withdraws it from donors until it is approved again.
 */

async function brief(applicationId: string) {
  const { data } = await adminClient()
    .from("donor_briefs")
    .select(
      "slug, headline, generated_by, approved_by, approved_at, review_outcome, published",
    )
    .eq("application_id", applicationId)
    .order("generated_at", { ascending: false })
    .limit(1)
    .single();
  return data;
}

/**
 * An unpublished brief must show nothing about the ministry. The route streams
 * behind a loading state, so Next answers HTTP 200 with its not-found page
 * (a "soft 404"); what matters is what the visitor receives.
 */
async function expectNotPublic(page: Page, slug: string, organizationName: string) {
  await page.goto(`/donors/${slug}`);
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  expect(await page.content()).not.toContain(organizationName);
}

test.describe.serial("SAVE Brief, approval, decision, publication", () => {
  test("the author drafts the brief, and an export is marked as a draft", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}/brief`);

    await page.getByLabel("Headline").fill("E2E fixture brief: faithful local discipleship");
    await page
      .getByLabel("Ministry description")
      .fill("E2E fixture: a test ministry that trains volunteers to lead discipleship groups.");
    await page.getByPlaceholder("Commendation 1").fill("E2E: consistent leadership character");
    await page.getByPlaceholder("Caution 1").fill("E2E: small independent board");
    await page.getByLabel("Include voice alignment in the donor brief").check();
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Publish to donors" })).toBeDisabled();

    const saved = await brief(state.applicationId!);
    expect(saved?.generated_by).toBe(state.author.userId);
    expect(saved?.approved_by).toBeNull();
    expect(saved?.published).toBe(false);
    updateRunState({ briefSlug: saved!.slug! });

    await page.goto(`/applications/${state.applicationId}/brief/export`);
    await expect(page.getByText(/Draft\. A second reviewer has not approved this brief/)).toBeVisible();

    // Not published, so nothing is public yet.
    await signOut(page);
    await expectNotPublic(page, saved!.slug!, state.ministry.organizationName);
  });

  test("the author cannot approve their own brief", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    await expect(
      page.getByText("You wrote this brief, so you cannot be its second reviewer.").first(),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve as second reviewer" })).toBeDisabled();

    // Going around the disabled button is refused by the server too.
    const direct = await page.request.post("/api/brief/approve", {
      data: { application_id: state.applicationId },
    });
    expect(direct.status()).toBe(400);
    expect((await brief(state.applicationId!))?.approved_by).toBeNull();
  });

  test("an independent reviewer asks for changes, then approves the revision", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.reviewer, `/applications/${state.applicationId}`);
    await page
      .getByLabel("Reason for requesting changes")
      .fill("E2E: name the board's independent members in the description.");
    await page.getByRole("button", { name: "Request changes" }).click();
    await expect
      .poll(async () => (await brief(state.applicationId!))?.review_outcome, { timeout: 20_000 })
      .toBe("changes_requested");
    await signOut(page);

    // The author sees the request in the workspace, then revises.
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    await expect(page.getByText("A reviewer asked for changes")).toBeVisible();
    await page.goto(`/applications/${state.applicationId}/brief`);
    await page
      .getByLabel("Ministry description")
      .fill(
        "E2E fixture: a test ministry that trains volunteers to lead discipleship groups, overseen by three independent board members.",
      );
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible({ timeout: 20_000 });
    await signOut(page);

    // The reviewer approves.
    await signIn(page, state.reviewer, `/applications/${state.applicationId}`);
    await page.getByRole("button", { name: "Approve as second reviewer" }).click();
    await expect(page.getByText("Second reviewer approved")).toBeVisible({ timeout: 20_000 });

    const approved = await brief(state.applicationId!);
    expect(approved?.approved_by).toBe(state.reviewer.userId);
    expect(approved?.generated_by).toBe(state.author.userId);
    expect(approved?.approved_by).not.toBe(approved?.generated_by);
  });

  test("an administrator records the formal decision", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    const decision = page.locator("#decision");
    await decision.getByLabel("SAVE decision").selectOption("approved");
    await decision
      .getByLabel("Decision notes for the ministry")
      .fill("E2E fixture: approved after independent review.");
    await decision.getByRole("button", { name: "Record SAVE decision" }).click();
    await expect(page.getByText(/SAVE decision recorded: Approved/)).toBeVisible({
      timeout: 20_000,
    });

    const { data: application } = await adminClient()
      .from("applications")
      .select("decision, decision_made_by")
      .eq("id", state.applicationId!)
      .single();
    expect(application?.decision).toBe("approved");
    expect(application?.decision_made_by).toBe(state.author.userId);
  });

  test("the brief is published and the public page appears", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}/brief`);
    await page.getByRole("button", { name: "Publish to donors" }).click();
    await expect(page.getByText("Donor brief published.")).toBeVisible({ timeout: 20_000 });
    expect((await brief(state.applicationId!))?.published).toBe(true);

    // List the ministry in the donor library.
    await page.goto(`/applications/${state.applicationId}`);
    await page.getByRole("button", { name: "List in library" }).click();
    await expect(page.getByRole("button", { name: "Remove from library" })).toBeVisible({
      timeout: 20_000,
    });
    await signOut(page);

    const response = await page.goto(`/donors/${state.briefSlug}`);
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: state.ministry.organizationName }),
    ).toBeVisible();

    const briefPage = await page.goto(`/brief/${state.briefSlug}`);
    expect(briefPage?.status()).toBe(200);
  });

  test("a donor sees the ministry, and nothing internal reaches the donor's browser", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.donor, "/donors");
    await expect(page.getByRole("heading", { name: "Verified Ministries" })).toBeVisible();
    await expect(page.getByText(state.ministry.organizationName).first()).toBeVisible();

    // The whole server response, not only what is on screen. Sign-in lands here
    // by a client-side redirect, whose data arrives by fetch and never sits in
    // the DOM, so page.content() would miss it: request the page itself, with
    // the donor's session, and read the props serialised for the browser.
    const html = await (await page.request.get("/donors")).text();
    for (const secret of [
      state.author.email,
      state.reviewer.email,
      "E2E internal note",
      "name the board's independent members",
    ]) {
      expect(html, `donor page leaked: ${secret}`).not.toContain(secret);
    }

    // The other ministry is not published and must not appear.
    await expect(page.getByText(`E2E Other Ministry ${state.runId}`)).toHaveCount(0);
  });

  test("a material edit after approval takes the brief off the public site", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}/brief`);
    await page.getByLabel("Headline").fill("E2E fixture brief: headline changed after approval");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(
      page.getByText(/second-reviewer approval was revoked and the brief is no longer live/),
    ).toBeVisible({ timeout: 20_000 });

    const revised = await brief(state.applicationId!);
    expect(revised?.approved_by).toBeNull();
    expect(revised?.published).toBe(false);

    await signOut(page);
    await expectNotPublic(page, state.briefSlug!, state.ministry.organizationName);
  });
});

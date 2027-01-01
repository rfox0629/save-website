import { expect, type APIRequestContext, type Page } from "@playwright/test";

import { adminClient } from "./env";
import { declareNoConflict } from "./ui";

export const APPROVAL_BANNER =
  "You are approving exactly what donors will see. Anything in the grey area is for staff only.";

/** The answer everyone who acts on the fixture ministry gives (declarations). */
export const NO_CONFLICT = {
  has_disqualifying_conflict: false,
  relationships: "None",
};

/**
 * Both addresses of a Brief. The first is the public summary; the second is the
 * full Brief, and sends anyone but a donor or staff to the first (M-12).
 */
export function publicBriefPaths(slug: string) {
  return [`/donors/${slug}`, `/brief/${slug}`];
}

/** The Brief as stored, with the hash of its latest version. */
export async function storedBrief(applicationId: string) {
  const { data, error } = await adminClient()
    .from("donor_briefs")
    .select(
      "id, slug, headline, generated_by, approved_by, approved_at, approved_version_id, review_outcome, published, recommendation_level, versions:brief_versions!brief_versions_brief_id_fkey(id, version, content, content_hash)",
    )
    .eq("application_id", applicationId)
    .order("version", { ascending: false, referencedTable: "versions" })
    .maybeSingle();
  expect(error).toBeNull();

  return data;
}

/** What the second reviewer's screen sends for the Brief as it stands. */
export async function approvalRequest(applicationId: string) {
  const { data: basis } = await adminClient().rpc("brief_approval_basis", {
    p_application_id: applicationId,
  });
  const brief = await storedBrief(applicationId);

  return {
    application_id: applicationId,
    approve: true,
    basis,
    concerns_addressed: true,
    content_hash: brief?.versions[0].content_hash,
    declaration: NO_CONFLICT,
  };
}

/** What the Brief editor sends to publish the approval it shows. */
export async function publicationRequest(applicationId: string) {
  return {
    action: "publish",
    application_id: applicationId,
    approved_at: (await storedBrief(applicationId))?.approved_at,
    declaration: NO_CONFLICT,
  };
}

/**
 * Approves and publishes through SAVE's own routes, each in the person's own
 * session, for tests about what happens to a published Brief afterwards.
 */
export async function approveAndPublish(
  applicationId: string,
  { lead, reviewer }: { lead: APIRequestContext; reviewer: APIRequestContext },
) {
  if (!(await storedBrief(applicationId))?.approved_by) {
    const approved = await reviewer.post("/api/brief/approve", {
      data: await approvalRequest(applicationId),
    });
    expect(approved.status(), await approved.text()).toBe(200);
  }
  const published = await lead.post("/api/brief", {
    data: await publicationRequest(applicationId),
  });
  expect(published.status(), await published.text()).toBe(200);
}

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
  await expect(
    decision.getByText("SAVE decision: Assessment completed"),
  ).toBeVisible();
  await decision
    .getByLabel("Decision notes for the ministry")
    .fill("E2E fixture: approved after independent review.");
  const record = decision.getByRole("button", { name: "Record SAVE decision" });
  await expect(record).toBeDisabled();
  await declareNoConflict(decision, "assessment_lead");
  await record.click();
  await expect(
    page.getByText(/SAVE decision recorded: Assessment completed/),
  ).toBeVisible({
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

/** A proposal to decline, and a second person's approval, through the routes. */
export async function declineWithTwoPeople(
  applicationId: string,
  reasons: string,
  { lead, reviewer }: { lead: APIRequestContext; reviewer: APIRequestContext },
) {
  const url = `/api/applications/${applicationId}/decline`;
  const proposed = await reviewer.post(url, {
    data: { action: "propose", declaration: NO_CONFLICT, reasons },
  });
  expect(proposed.status(), await proposed.text()).toBe(200);
  const approved = await lead.post(url, {
    data: {
      action: "approve",
      declaration: NO_CONFLICT,
      proposal_id: (await openProposal(applicationId))!.id,
    },
  });
  expect(approved.status(), await approved.text()).toBe(200);
}

/** The proposal to decline that waits for a second person. */
export async function openProposal(applicationId: string) {
  const { data, error } = await adminClient()
    .from("decline_proposals")
    .select("id, reasons, proposed_actor_name")
    .eq("application_id", applicationId)
    .is("outcome", null)
    .maybeSingle();
  expect(error).toBeNull();

  return data;
}

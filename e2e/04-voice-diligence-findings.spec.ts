import { expect, test, type Page } from "@playwright/test";

import { adminClient } from "./support/env";
import { loadRunState } from "./support/identities";
import { signIn, signOut } from "./support/ui";

/**
 * Stage 4 — Voice Alignment (3 internal and 2 external confidential
 * responses, then a synthesis), a recorded in-person engagement with the
 * leadership, and findings plus a roadmap shared with the ministry.
 */

type Kind = "internal" | "external";

async function createInvite(page: Page, kind: Kind, n: number, runId: string) {
  // The block holding this card's heading and button, but not the other card.
  const [own, other] =
    kind === "internal"
      ? ["Request internal feedback", "Request external feedback"]
      : ["Request external feedback", "Request internal feedback"];
  const card = page
    .locator("section, div")
    .filter({ has: page.getByRole("heading", { name: own }) })
    .filter({ hasNot: page.getByRole("heading", { name: other }) })
    .filter({ has: page.getByRole("button", { name: "Create invite" }) })
    .first();
  await card.getByLabel("Respondent name").fill(`E2E ${kind} respondent ${n}`);
  await card
    .getByLabel("Respondent email")
    .fill(`e2e-${kind}-${n}-${runId}@example.test`);
  await card
    .getByLabel("Role or relationship")
    .fill(kind === "internal" ? "Staff" : "Partner");
  await card.getByRole("button", { name: "Create invite" }).click();
  // Wait for this invite in the list, not just any "Invite ready" message.
  await expect(
    page.getByText(`e2e-${kind}-${n}-${runId}@example.test`, { exact: true }),
  ).toBeVisible({ timeout: 20_000 });
}

async function respond(page: Page, token: string, kind: Kind) {
  await page.goto(`/voice-alignment/${token}`);
  await page
    .getByLabel(
      kind === "internal"
        ? /role or relationship/i
        : /your relationship to the organization/i,
    )
    .fill(kind === "internal" ? "Staff member" : "Local pastor");
  await page
    .getByLabel(
      kind === "internal"
        ? /How long you.ve been involved/
        : /How long you.ve known or observed them/,
    )
    .fill("Four years");

  if (kind === "internal") {
    await page
      .getByLabel(/leader.s character/)
      .fill("E2E fixture: humble, consistent, and accountable.");
    await page
      .getByLabel(/do especially well/)
      .fill("E2E fixture: patient one-to-one discipleship.");
    await page
      .getByLabel(/opportunities for growth/)
      .fill("E2E fixture: written policies for volunteers.");
    await page
      .getByLabel(/internal culture/)
      .fill("E2E fixture: prayerful and open to correction.");
    await page
      .getByRole("group", {
        name: /trust this leader with greater responsibility/,
      })
      .getByRole("radio", { name: "Yes" })
      .check();
  } else {
    await page
      .getByLabel(/describe this organization or its leadership/)
      .fill("E2E fixture: a steady presence in the neighbourhood.");
    await page
      .getByLabel(/stands out most positively/)
      .fill("E2E fixture: follow-through on commitments.");
    await page
      .getByLabel(/concerns or inconsistencies/)
      .fill("E2E fixture: none observed in four years.");
    await page
      .getByRole("group", { name: /recommend this organization for support/ })
      .getByRole("radio", { name: "Yes" })
      .check();
  }

  await page.getByRole("button", { name: "Share Your Perspective" }).click();
  await expect(
    page.getByText("Thank you for sharing your perspective."),
  ).toBeVisible({
    timeout: 20_000,
  });
}

test.describe.serial("Voice Alignment, time with leadership, findings", () => {
  test("staff invite five references and each responds confidentially", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(
      page,
      state.author,
      `/applications/${state.applicationId}/voice-alignment`,
    );

    for (const n of [1, 2, 3])
      await createInvite(page, "internal", n, state.runId);
    for (const n of [1, 2])
      await createInvite(page, "external", n, state.runId);

    const admin = adminClient();
    const { data: requests } = await admin
      .from("voice_alignment_requests")
      .select("invite_token, request_type, status")
      .eq("application_id", state.applicationId!);
    expect(requests).toHaveLength(5);

    // Respondents are not SAVE users: answer with no session at all.
    await signOut(page);
    for (const request of requests ?? []) {
      await respond(page, request.invite_token, request.request_type as Kind);
    }

    // A used link cannot be answered twice.
    await page.goto(`/voice-alignment/${requests![0]!.invite_token}`);
    await expect(page.getByText(/Perspective already shared/i)).toBeVisible();

    const { data: responded } = await admin
      .from("voice_alignment_requests")
      .select("status")
      .eq("application_id", state.applicationId!);
    expect((responded ?? []).every((row) => row.status === "responded")).toBe(
      true,
    );
  });

  test("staff generate the Voice Alignment synthesis", async ({ page }) => {
    const state = loadRunState();
    await signIn(
      page,
      state.author,
      `/applications/${state.applicationId}/voice-alignment`,
    );
    await page
      .getByRole("button", { name: /Generate synthesis|Regenerate/ })
      .click();

    const admin = adminClient();
    await expect
      .poll(
        async () =>
          (
            await admin
              .from("voice_alignment_summaries")
              .select("status")
              .eq("application_id", state.applicationId!)
              .maybeSingle()
          ).data?.status ?? null,
        { timeout: 30_000 },
      )
      .not.toBeNull();
  });

  test("staff record an in-person engagement with the leadership", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    const diligence = page.locator("#diligence");
    await diligence
      .getByRole("button", { name: "Record an engagement" })
      .click();
    await diligence
      .getByLabel("Narrative")
      .fill("E2E fixture: a site visit and shared meal.");
    await diligence.getByRole("button", { name: "Save engagement" }).click();
    // Exact: "No in-person time recorded yet" also contains these words.
    await expect(
      page.getByText("In-person time recorded", { exact: true }),
    ).toBeVisible({
      timeout: 20_000,
    });

    await expect
      .poll(
        async () =>
          (
            await adminClient()
              .from("diligence_engagements")
              .select("id", { count: "exact", head: true })
              .eq("application_id", state.applicationId!)
          ).count,
        { timeout: 10_000 },
      )
      .toBe(1);
  });

  test("findings stay internal until shared, then the ministry reads them", async ({
    page,
  }) => {
    const state = loadRunState();

    // Before sharing, the ministry sees nothing.
    await signIn(page, state.ministry, "/portal/findings");
    await expect(
      page.getByText("Your findings are not ready yet."),
    ).toBeVisible();
    await signOut(page);

    await signIn(page, state.author, `/applications/${state.applicationId}`);
    const roadmap = page.locator("#roadmap");
    await roadmap.getByRole("button", { name: "Add a roadmap item" }).click();
    await roadmap
      .getByLabel("Title")
      .fill("E2E: adopt a written conflict-of-interest policy");
    await roadmap.getByRole("button", { name: "Save item" }).click();
    await expect(
      roadmap.getByText("E2E: adopt a written conflict-of-interest policy"),
    ).toBeVisible({
      timeout: 20_000,
    });

    await page
      .getByLabel(/^Note\*?$/)
      .fill("E2E finding: governance is sound but undocumented.");
    await page.getByLabel("Write this as a finding for the ministry.").check();
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(
      page
        .getByText("E2E finding: governance is sound but undocumented.")
        .first(),
    ).toBeVisible({ timeout: 20_000 });

    // An internal note must never reach the ministry.
    await page
      .getByLabel(/^Note\*?$/)
      .fill("E2E internal note: do not show the ministry.");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(
      page.getByText("E2E internal note: do not show the ministry.").first(),
    ).toBeVisible({
      timeout: 20_000,
    });

    await page
      .getByRole("button", { name: "Share findings with the ministry" })
      .click();
    await expect(
      page.getByText("Findings are with the ministry", { exact: true }),
    ).toBeVisible({
      timeout: 20_000,
    });
    await signOut(page);

    await signIn(page, state.ministry, "/portal/findings");
    await expect(
      page.getByText("What your reviewer has concluded."),
    ).toBeVisible();
    await expect(
      page.getByText("E2E finding: governance is sound but undocumented."),
    ).toBeVisible();
    await expect(
      page.getByText("E2E: adopt a written conflict-of-interest policy"),
    ).toBeVisible();
    await expect(
      page.getByText("E2E internal note: do not show the ministry."),
    ).toHaveCount(0);
  });
});

import { expect, test, type Page } from "@playwright/test";

import { adminClient } from "./support/env";
import { BOARD_ANSWER, DILIGENCE_ANSWER } from "./support/fixtures";
import { loadRunState } from "./support/identities";
import { signIn, signOut } from "./support/ui";
import { respond, type Kind } from "./support/voice-alignment";

/**
 * Stage 4 — Voice Alignment (3 internal and 2 external confidential
 * responses, then a synthesis), a recorded in-person engagement with the
 * leadership, and findings plus a roadmap shared with the ministry.
 */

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
  await card.getByLabel("Role or relationship").fill(kind === "internal" ? "Staff" : "Partner");
  await card.getByRole("button", { name: "Create invite" }).click();
  // Wait for this invite in the list, not just any "Invite ready" message.
  await expect(
    page.getByText(`e2e-${kind}-${n}-${runId}@example.test`, { exact: true }),
  ).toBeVisible({ timeout: 20_000 });
}

test.describe.serial("Voice Alignment, time with leadership, findings", () => {
  test("staff invite five references and each responds confidentially", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}/voice-alignment`);

    for (const n of [1, 2, 3]) await createInvite(page, "internal", n, state.runId);
    for (const n of [1, 2]) await createInvite(page, "external", n, state.runId);

    const admin = adminClient();
    const { data: requests } = await admin
      .from("voice_alignment_requests")
      .select("invite_token, request_type, status")
      .eq("application_id", state.applicationId!);
    expect(requests).toHaveLength(5);

    // Respondents are not SAVE users: answer with no session at all.
    await signOut(page);
    const boardMember = requests!.find((request) => request.request_type === "internal");
    for (const request of requests ?? []) {
      await respond(page, request.invite_token, request.request_type as Kind, {
        onBoard: request === boardMember,
      });
    }

    // A used link cannot be answered twice.
    await page.goto(`/voice-alignment/${requests![0]!.invite_token}`);
    await expect(page.getByText(/Perspective already shared/i)).toBeVisible();

    const { data: responded } = await admin
      .from("voice_alignment_requests")
      .select("status")
      .eq("application_id", state.applicationId!);
    expect((responded ?? []).every((row) => row.status === "responded")).toBe(true);

    const { data: oversight } = await admin
      .from("voice_alignment_responses")
      .select("board_oversight_explanation, board_oversight_rating, is_board_member")
      .eq("application_id", state.applicationId!)
      .eq("request_type", "internal")
      .order("board_oversight_rating", { nullsFirst: false });
    expect(oversight).toEqual([
      {
        board_oversight_explanation: BOARD_ANSWER,
        board_oversight_rating: 2,
        is_board_member: true,
      },
      ...[1, 2].map(() => ({
        board_oversight_explanation: null,
        board_oversight_rating: null,
        is_board_member: false,
      })),
    ]);
  });

  test("staff compare leadership's view of the board with the members' own (M-6)", async ({
    page,
  }) => {
    const state = loadRunState();
    const path = `/applications/${state.applicationId}/voice-alignment`;

    const openings = async () =>
      (
        await adminClient()
          .from("staff_audit_events")
          .select("actor_id")
          .eq("application_id", state.applicationId!)
          .eq("action", "voice_alignment_responses_viewed")
      ).data;

    // The assessment lead declared no conflict, so they may open the answers.
    // The page itself carries none, and the history records each opening.
    await signIn(page, state.author, path);
    await expect(page.getByText("4 of 5")).toBeVisible();
    expect(await (await page.request.get(path)).text()).not.toContain(BOARD_ANSWER);
    expect(await openings()).toEqual([]);
    await page.getByRole("button", { name: "Show individual answers" }).click();
    await expect(page.getByText("Average of 1: 2.0 of 5")).toBeVisible();
    await expect(page.getByText(BOARD_ANSWER)).toBeVisible();
    expect(await openings()).toEqual([{ actor_id: state.author.userId }]);
    await signOut(page);

    // A reviewer who has declared nothing yet sees that someone answered, and
    // the server gives them no more than that.
    await signIn(page, state.reviewer, path);
    await expect(page.getByText("Individual answers are protected")).toBeVisible();
    await expect(page.getByText("4 of 5")).toBeVisible();
    const html = await (await page.request.get(path)).text();
    expect(html).not.toContain(BOARD_ANSWER);
    expect(html).not.toContain("2.0 of 5");
    const direct = await page.request.post(
      `/api/applications/${state.applicationId}/voice-alignment/board-answers`,
    );
    expect(direct.status()).toBe(403);
    expect(await direct.text()).not.toContain(BOARD_ANSWER);
    expect(await openings()).toHaveLength(1);

    // The ministry has no way in at all.
    await signOut(page);
    await signIn(page, state.ministry, "/portal");
    for (const address of [path, "/portal", "/portal/findings", "/portal/application"]) {
      const response = await page.request.get(address);
      expect(await response.text(), address).not.toContain(BOARD_ANSWER);
    }
  });

  test("the AI suggests a Voice Alignment status, and a reviewer confirms it (P-2)", async ({
    page,
  }) => {
    const state = loadRunState();
    const stored = async () =>
      (
        await adminClient()
          .from("voice_alignment_summaries")
          .select("status, confirmed_status, confirmed_by, confirmed_actor_name")
          .eq("application_id", state.applicationId!)
          .maybeSingle()
      ).data;
    await signIn(page, state.author, `/applications/${state.applicationId}/voice-alignment`);
    await page.getByRole("button", { name: "Generate synthesis" }).click();

    // A suggestion is not a finding.
    await expect(page.getByText("AI suggestion: Aligned")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Not confirmed by a reviewer yet")).toBeVisible();
    expect(await stored()).toMatchObject({ confirmed_status: null, status: "aligned" });

    // To conclude otherwise, a reviewer says why.
    const confirm = page.getByRole("button", { name: "Confirm status" });
    await expect(confirm).toBeDisabled();
    await page.getByLabel("Status you confirm").selectOption("misaligned");
    await expect(confirm).toBeDisabled();
    await page.getByLabel("Status you confirm").selectOption("aligned");
    await confirm.click();
    await expect(page.getByText(/^Confirmed by E2E Brief Author on /)).toBeVisible({
      timeout: 20_000,
    });
    expect(await stored()).toEqual({
      confirmed_actor_name: "E2E Brief Author",
      confirmed_by: state.author.userId,
      confirmed_status: "aligned",
      status: "aligned",
    });
  });

  test("staff record an in-person engagement with the leadership", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    const diligence = page.locator("#diligence");
    await diligence.getByRole("button", { name: "Record an engagement" }).click();
    await diligence.getByLabel("Narrative").fill("E2E fixture: a site visit and shared meal.");
    await diligence.getByRole("button", { name: "Save engagement" }).click();
    // Exact: "No in-person time recorded yet" also contains these words.
    await expect(page.getByText("In-person time recorded", { exact: true })).toBeVisible({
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

  test("a reviewer answers what the application no longer asks (M-8)", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    const question = "What would the ministry stop doing if funding fell by half?";
    const item = (text: string) =>
      page.locator("#diligence li").filter({ has: page.getByText(text, { exact: true }) });
    const reminder = (count: number) =>
      page.locator("#decision").getByText(`${count} diligence questions not yet recorded`);

    // All four are open, and the plan the ministry uploaded is pointed out.
    await expect(reminder(4)).toBeVisible();
    await expect(item(question).getByText("Not yet recorded")).toBeVisible();
    await expect(
      item("What is the ministry's plan for the next three years?").getByText("Document received"),
    ).toBeVisible();
    await expect(page.locator("#diligence").getByText("Document received")).toHaveCount(1);

    await page.getByRole("button", { name: `Record answer: ${question}` }).click();
    await item(question).getByLabel("What you learned, and how").fill(DILIGENCE_ANSWER);
    await item(question).getByRole("button", { name: "Save answer" }).click();
    await expect(item(question).getByText("Recorded", { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await expect(item(question).getByText(DILIGENCE_ANSWER)).toBeVisible();
    await expect(item(question).getByText(/E2E Brief Author/)).toBeVisible();
    await expect(reminder(3)).toBeVisible();

    const { data: note } = await adminClient()
      .from("reviewer_notes")
      .select("note, reviewer_actor_name")
      .eq("application_id", state.applicationId!)
      .eq("section", "Diligence question: Funding reduction")
      .single();
    expect(note).toEqual({
      note: DILIGENCE_ANSWER,
      reviewer_actor_name: "E2E Brief Author",
    });
  });

  test("findings stay internal until shared, then the ministry reads them", async ({
    page,
  }) => {
    const state = loadRunState();

    // Before sharing, the ministry sees nothing.
    await signIn(page, state.ministry, "/portal/findings");
    await expect(page.getByText("Your findings are not ready yet.")).toBeVisible();
    await signOut(page);

    await signIn(page, state.author, `/applications/${state.applicationId}`);
    const roadmap = page.locator("#roadmap");
    await roadmap.getByRole("button", { name: "Add a roadmap item" }).click();
    await roadmap.getByLabel("Title").fill("E2E: adopt a written conflict-of-interest policy");
    await roadmap.getByRole("button", { name: "Save item" }).click();
    await expect(roadmap.getByText("E2E: adopt a written conflict-of-interest policy")).toBeVisible({
      timeout: 20_000,
    });

    await page.getByLabel(/^Note\*?$/).fill("E2E finding: governance is sound but undocumented.");
    await page.getByLabel("Write this as a finding for the ministry.").check();
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(
      page.getByText("E2E finding: governance is sound but undocumented.").first(),
    ).toBeVisible({ timeout: 20_000 });

    // An internal note must never reach the ministry.
    await page.getByLabel(/^Note\*?$/).fill("E2E internal note: do not show the ministry.");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText("E2E internal note: do not show the ministry.").first()).toBeVisible({
      timeout: 20_000,
    });

    await page.getByRole("button", { name: "Share findings with the ministry" }).click();
    await expect(page.getByText("Findings are with the ministry", { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await signOut(page);

    await signIn(page, state.ministry, "/portal/findings");
    await expect(page.getByText("What your reviewer has concluded.")).toBeVisible();
    await expect(page.getByText("E2E finding: governance is sound but undocumented.")).toBeVisible();
    await expect(page.getByText("E2E: adopt a written conflict-of-interest policy")).toBeVisible();
    const html = await (await page.request.get("/portal/findings")).text();
    for (const internal of [
      "E2E internal note: do not show the ministry.",
      DILIGENCE_ANSWER,
      BOARD_ANSWER,
    ]) {
      expect(html).not.toContain(internal);
    }
  });
});

import { expect, test } from "@playwright/test";

import { completeApplication, INQUIRY_CHANGE } from "./support/application";
import { adminClient, signedInClient } from "./support/env";
import {
  DISCLOSED_LEGAL_ACTION,
  mockOpenAICalls,
  resetMockOpenAI,
  stallMockOpenAI,
  tinyPdf,
} from "./support/fixtures";
import { loadRunState } from "./support/identities";
import { declareNoConflict, signIn } from "./support/ui";

/**
 * Stage 3 — SAVE approves the inquiry, the ministry completes the Complete
 * Application with a document, and the assessment pipeline scores it.
 */
test.describe.serial("inquiry approval and Complete Application", () => {
  test("staff cannot decide an inquiry the ministry never submitted", async ({ page }) => {
    // The comparison ministry's application reads inquiry_submitted but holds
    // no inquiry at all, like a record created before submissions were kept.
    const state = loadRunState();
    const other = state.otherMinistry;
    await signIn(page, state.author, "/dashboard");

    for (const action of ["approve", "request_more_info", "decline"]) {
      const response = await page.request.post(
        `/api/applications/${other.applicationId}/inquiry-decision`,
        { data: { action, staffNote: "E2E fixture note" } },
      );
      expect(response.status(), action).toBe(400);
      expect((await response.json()).error, action).toContain(
        "The ministry has not submitted this inquiry yet",
      );
    }

    // A saved draft is not a submission either.
    const admin = adminClient();
    const { error } = await admin.from("inquiry_responses").insert({
      application_id: other.applicationId!,
      funding_sources: [],
      lead_name: "E2E fixture draft",
      raw_data: {},
      submitted_at: null,
    });
    expect(error).toBeNull();
    const draft = await page.request.post(
      `/api/applications/${other.applicationId}/inquiry-decision`,
      { data: { action: "approve" } },
    );
    expect(draft.status()).toBe(400);

    const { data: application } = await admin
      .from("applications")
      .select("status")
      .eq("id", other.applicationId!)
      .single();
    expect(application?.status).toBe("inquiry_submitted");
    const { count } = await admin
      .from("inquiry_events")
      .select("id", { count: "exact", head: true })
      .eq("application_id", other.applicationId!);
    expect(count).toBe(0);

    // Leave the comparison ministry as later stages expect it.
    await admin.from("inquiry_responses").delete().eq("application_id", other.applicationId!);
  });

  test("staff find the inquiry in the queue and approve it", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, "/dashboard");
    await expect(page).toHaveURL(/\/dashboard/);

    await page
      .locator("tr", { hasText: state.ministry.organizationName })
      .getByRole("link", { name: "Open" })
      .click();
    await expect(page).toHaveURL(new RegExp(`/applications/${state.applicationId}`));

    // Staff read an "Other" referral with the ministry's own description.
    await expect(
      page.getByText("Other — E2E fixture: a fictional newsletter"),
    ).toBeVisible();

    // The disclosed legal action: the ministry's explanation, and one medium
    // flag asking for follow-up.
    await expect(page.getByText(DISCLOSED_LEGAL_ACTION)).toBeVisible();
    await expect(
      page.locator("#flags").getByText(/Legal action in the last five years was disclosed/),
    ).toBeVisible();

    const decision = page.locator("#decision");
    await decision.getByRole("button", { name: "Approve inquiry" }).click();
    // The lead declares any conflict of interest before opening the assessment.
    const confirm = decision.getByRole("button", { name: "Approve and open the assessment" });
    await expect(confirm).toBeDisabled();
    await declareNoConflict(decision, "assessment_lead");
    await confirm.click();

    const admin = adminClient();
    await expect
      .poll(
        async () =>
          (
            await admin
              .from("applications")
              .select("status")
              .eq("id", state.applicationId!)
              .single()
          ).data?.status,
        { timeout: 20_000 },
      )
      .toBe("inquiry_approved");

    // The decision and its event are saved together.
    const { data: events } = await admin
      .from("inquiry_events")
      .select("kind")
      .eq("application_id", state.applicationId!)
      .order("created_at");
    expect(events?.map((event) => event.kind)).toEqual(["submitted", "approved"]);
  });

  test("the ministry completes and submits the Complete Application", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.ministry, "/portal");
    await page.getByRole("link", { name: "Open Complete Application" }).click();
    await expect(page).toHaveURL(/\/portal\/application/);
    await completeApplication(page, { runId: state.runId });

    const admin = adminClient();
    const { data: vetting } = await admin
      .from("vetting_responses")
      .select("submitted_at, leader_marital_status, board_confrontation_willingness, raw_data")
      .eq("application_id", state.applicationId!)
      .single();
    expect(vetting?.submitted_at).not.toBeNull();
    // The answers recorded are the ones chosen above, saved by the form that
    // requires every answer to be chosen.
    expect(vetting?.leader_marital_status).toBe("Married and stable");
    expect(vetting?.board_confrontation_willingness).toBe(4);
    expect((vetting?.raw_data as Record<string, unknown>).answer_form).toBe(
      "explicit-answers-v1",
    );
    // The shorter form (M-8), its correction to the inquiry, the answer that
    // replaced the suggestion, and ECFA as current, former or never (F-3).
    expect(vetting?.raw_data).toMatchObject({
      ecfa_member: false,
      ecfa_status: "never",
      form_version: "2027-shorter-v1",
      inquiry_changes: INQUIRY_CHANGE,
      inquiry_still_accurate: false,
      primary_output_count: 40,
      signatory_name: "E2E Lead Leader",
    });
    // The inquiry itself stays as it was submitted.
    const { data: inquiry } = await admin
      .from("inquiry_responses")
      .select("annual_reach, board_size")
      .eq("application_id", state.applicationId!)
      .single();
    expect(inquiry).toEqual({ annual_reach: 240, board_size: 5 });

    const { data: documents } = await admin
      .from("documents")
      .select("document_type, reviewed, storage_path, uploaded_by")
      .eq("application_id", state.applicationId!);
    expect(documents?.map((document) => document.document_type).sort()).toEqual([
      "bylaws",
      "strategic_plan",
    ]);
    for (const document of documents ?? []) {
      expect(document.reviewed).toBe(false);
      expect(document.storage_path.startsWith(`${state.organizationId}/`)).toBe(true);
      expect(document.uploaded_by).toBeTruthy();
    }
  });

  test("a document SAVE holds cannot be replaced, before or after review", async () => {
    const state = loadRunState();
    const admin = adminClient();
    const ministry = await signedInClient(state.ministry);
    const bucket = "ministry-documents";

    const { data: document } = await admin
      .from("documents")
      .select("id, storage_path")
      .eq("application_id", state.applicationId!)
      .eq("document_type", "bylaws")
      .single();
    const path = document!.storage_path;
    // Every upload is stored under a path of its own.
    expect(path).toMatch(
      new RegExp(`^${state.organizationId}/vetting/bylaws/[0-9a-f-]{32,36}-e2e-bylaws\\.pdf$`),
    );

    const stored = async () => (await admin.storage.from(bucket).download(path)).data!.text();
    const original = await stored();
    expect(original).toContain("E2E fixture: bylaws");

    const tryToReplace = async (when: string) => {
      const replacement = tinyPdf(`replacement ${when}`);
      const upsert = await ministry.storage
        .from(bucket)
        .upload(path, replacement, { contentType: "application/pdf", upsert: true });
      expect(upsert.error, `upload over the file ${when}`).not.toBeNull();

      const update = await ministry.storage
        .from(bucket)
        .update(path, replacement, { contentType: "application/pdf" });
      expect(update.error, `update of the file ${when}`).not.toBeNull();

      const move = await ministry.storage
        .from(bucket)
        .move(path, `${state.organizationId}/vetting/bylaws/moved-${when}.pdf`);
      expect(move.error, `move of the file ${when}`).not.toBeNull();

      await ministry.storage.from(bucket).remove([path]);

      expect(await stored(), `the stored file ${when}`).toBe(original);
    };

    await tryToReplace("before review");

    await admin.from("documents").update({ reviewed: true }).eq("id", document!.id);
    await tryToReplace("after review");
  });

  test("the assessment pipeline scores the application", async () => {
    const state = loadRunState();
    const admin = adminClient();

    await expect
      .poll(
        async () =>
          (
            await admin
              .from("applications")
              .select("status")
              .eq("id", state.applicationId!)
              .single()
          ).data?.status,
        { timeout: 90_000, intervals: [2_000] },
      )
      .toBe("under_review");

    const { data: score } = await admin
      .from("scores")
      .select("id, total_score, is_hard_stop")
      .eq("application_id", state.applicationId!)
      .single();
    expect(score?.is_hard_stop).toBe(false);
    expect(typeof score?.total_score).toBe("number");

    const { count: components } = await admin
      .from("score_components")
      .select("id", { count: "exact", head: true })
      .eq("score_id", score!.id);
    expect(components ?? 0).toBeGreaterThan(0);

    const { data: checks } = await admin
      .from("external_checks")
      .select("source")
      .eq("application_id", state.applicationId!);
    const sources = (checks ?? []).map((check) => check.source);
    // The AI checks ran against the OpenAI stand-in, not the real service.
    expect(sources).toContain("bylaws_analysis");
    expect(sources).toContain("news_search");

    // The disclosure is flagged once, however often the checks run.
    const { count: disclosures } = await admin
      .from("risk_flags")
      .select("id", { count: "exact", head: true })
      .eq("application_id", state.applicationId!)
      .eq("flag_code", "disclosed_legal_action");
    expect(disclosures).toBe(1);

    const endpoints = (await mockOpenAICalls()).map((call) => call.endpoint);
    expect(endpoints).toContain("responses.document");
    expect(endpoints).toContain("responses.search");
  });

  test("a score override outside the category's range is refused", async ({ page }) => {
    const state = loadRunState();
    const admin = adminClient();
    const readScore = async () =>
      (
        await admin
          .from("scores")
          .select("governance_score, total_score, override_by, override_notes")
          .eq("application_id", state.applicationId!)
          .single()
      ).data;
    const before = await readScore();

    await signIn(page, state.author, `/applications/${state.applicationId}`);

    for (const score of [16, 999, -1, 2.5, "ten"]) {
      const response = await page.request.post(
        `/api/applications/${state.applicationId}/scores/override`,
        { data: { category: "governance", note: "E2E fixture: out-of-range override", score } },
      );
      expect(response.status(), String(score)).toBe(400);
      expect((await response.json()).error).toMatch(/whole number from 0 to 15/);
    }

    expect(await readScore()).toEqual(before);
  });

  test("an AI check that never answers cannot hold up scoring", async ({ page }) => {
    const state = loadRunState();
    const admin = adminClient();
    const applicationId = state.applicationId!;
    const searchEvidence = async () =>
      (
        await admin
          .from("external_checks")
          .select("id, source, summary")
          .eq("application_id", applicationId)
          .in("source", ["ecfa_search", "news_search"])
          .order("source")
      ).data;
    const scoreCount = async () =>
      (
        await admin
          .from("scores")
          .select("id", { count: "exact", head: true })
          .eq("application_id", applicationId)
      ).count ?? 0;

    const evidenceBefore = await searchEvidence();
    expect(evidenceBefore?.map((row) => row.source)).toEqual(["ecfa_search", "news_search"]);
    const scoresBefore = await scoreCount();

    await signIn(page, state.author, `/applications/${applicationId}`);
    await stallMockOpenAI("responses.search");

    try {
      const startedAt = Date.now();
      const response = await page.request.post(`/api/vetting/${applicationId}/run`);
      expect(response.status()).toBe(200);

      // The run route stops after 60 seconds, so the run must score inside that.
      await expect
        .poll(scoreCount, { timeout: 60_000, intervals: [2_000] })
        .toBe(scoresBefore + 1);
      expect(Date.now() - startedAt).toBeLessThan(60_000);

      // The unanswered searches were abandoned, not left open...
      await expect
        .poll(async () =>
          (await mockOpenAICalls())
            .filter((call) => call.stalled)
            .map((call) => Boolean(call.abandoned)),
        )
        .toEqual([true, true]);

      // ...and the evidence the earlier run recorded is still on file, with
      // the history saying which checks kept it.
      expect(await searchEvidence()).toEqual(evidenceBefore);
      const { data: evaluation } = await admin
        .from("staff_audit_events")
        .select("actor_id, details")
        .eq("application_id", applicationId)
        .eq("action", "evaluation_recorded")
        .order("occurred_at", { ascending: false })
        .limit(1)
        .single();
      expect(evaluation?.actor_id).toBe(state.author.userId);
      expect(evaluation?.details.incomplete).toEqual(
        expect.arrayContaining(["ecfa_search", "news_search"]),
      );
    } finally {
      await resetMockOpenAI();
    }
  });

  test("staff see a submission that was never evaluated, and can evaluate it", async ({
    page,
  }) => {
    const state = loadRunState();
    const admin = adminClient();
    const { applicationId } = state.otherMinistry;
    const status = async () =>
      (
        await admin
          .from("applications")
          .select("status")
          .eq("id", applicationId!)
          .single()
      ).data?.status;

    // The second fixture ministry submitted its Complete Application ten
    // minutes ago, and the run that should have followed never started.
    const tenMinutesAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    const inquiry = await admin
      .from("inquiry_responses")
      .insert({ application_id: applicationId!, submitted_at: tenMinutesAgo });
    expect(inquiry.error).toBeNull();
    const vetting = await admin
      .from("vetting_responses")
      .insert({ application_id: applicationId!, submitted_at: tenMinutesAgo });
    expect(vetting.error).toBeNull();
    const moved = await admin
      .from("applications")
      .update({ status: "vetting_submitted" })
      .eq("id", applicationId!);
    expect(moved.error).toBeNull();

    await signIn(page, state.author, "/dashboard");
    const row = page.getByRole("row", {
      name: new RegExp(`E2E Other Ministry ${state.runId}`),
    });
    await expect(row.getByText("Evaluation not run")).toBeVisible();
    // The main fixture ministry's evaluation finished, so it is not marked.
    await expect(page.getByText("Evaluation not run")).toHaveCount(1);

    await page.goto(`/applications/${applicationId}`);
    await expect(page.getByText("Evaluation did not finish")).toBeVisible();

    await page.getByRole("button", { name: "Run assessment pipeline" }).click();
    await expect(page.getByText(/Running in the background/)).toBeVisible();
    await expect
      .poll(status, { timeout: 60_000, intervals: [2_000] })
      .not.toBe("vetting_submitted");

    await page.reload();
    await expect(page.getByRole("button", { name: "Run assessment pipeline" })).toBeVisible();
    await expect(page.getByText("Evaluation did not finish")).toHaveCount(0);

    await page.goto("/dashboard");
    await expect(row).toBeVisible();
    await expect(page.getByText("Evaluation not run")).toHaveCount(0);
  });
});

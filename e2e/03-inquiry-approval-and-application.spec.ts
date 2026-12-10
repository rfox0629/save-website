import { expect, test } from "@playwright/test";

import { adminClient, signedInClient } from "./support/env";
import {
  mockOpenAICalls,
  resetMockOpenAI,
  stallMockOpenAI,
  tinyPdf,
} from "./support/fixtures";
import { loadRunState } from "./support/identities";
import {
  answerYesNo,
  chooseRating,
  declareNoConflict,
  signIn,
  tickOption,
} from "./support/ui";

/**
 * Stage 3 — SAVE approves the inquiry, the ministry completes the Complete
 * Application with a document, and the assessment pipeline scores it.
 */
test.describe.serial("inquiry approval and Complete Application", () => {
  test("staff cannot decide an inquiry the ministry never submitted", async ({
    page,
  }) => {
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
    await admin
      .from("inquiry_responses")
      .delete()
      .eq("application_id", other.applicationId!);
  });

  test("staff find the inquiry in the queue and approve it", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.author, "/dashboard");
    await expect(page).toHaveURL(/\/dashboard/);

    await page
      .locator("tr", { hasText: state.ministry.organizationName })
      .getByRole("link", { name: "Open" })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/applications/${state.applicationId}`),
    );

    const decision = page.locator("#decision");
    await decision.getByRole("button", { name: "Approve inquiry" }).click();
    // The lead declares any conflict of interest before opening the assessment.
    const confirm = decision.getByRole("button", {
      name: "Approve and open the assessment",
    });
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

    // The decision updates the status first and records its event second, so
    // wait for the event rather than read it the moment the status changes.
    const eventKinds = async () =>
      (
        (
          await admin
            .from("inquiry_events")
            .select("kind")
            .eq("application_id", state.applicationId!)
        ).data ?? []
      ).map((event) => event.kind);
    await expect.poll(eventKinds, { timeout: 20_000 }).toContain("approved");
    expect(await eventKinds()).toContain("submitted");
  });

  test("the ministry completes and submits the Complete Application", async ({
    page,
  }) => {
    const state = loadRunState();
    await signIn(page, state.ministry, "/portal");
    await page.getByRole("link", { name: "Open Complete Application" }).click();
    await expect(page).toHaveURL(/\/portal\/application/);
    await expect(page.getByText(/Step 1 of 8/i)).toBeVisible();

    const next = async (step: number) => {
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(
        page.getByText(new RegExp(`Step ${step} of 8`, "i")),
      ).toBeVisible({
        timeout: 20_000,
      });
    };

    // Nothing is pre-selected: a step with unanswered choices is refused,
    // with a plain message, rather than passing on the form's own defaults.
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(
      page.getByText("Select marital status.").first(),
    ).toBeVisible();
    await expect(page.getByText("Choose Yes or No.").first()).toBeVisible();
    await expect(page.getByText(/Step 1 of 8/i)).toBeVisible();

    // 1 Leadership Character
    await page
      .locator('[name="leader_conversion_narrative"]')
      .fill("E2E fixture narrative: came to faith through a campus ministry.");
    await page
      .locator('[name="leader_marital_status"]')
      .selectOption("Married and stable");
    await page
      .locator('[name="leader_accountability"]')
      .selectOption("Yes, formal structure");
    await page
      .locator('[name="decision_making_model"]')
      .selectOption("Board approval required");
    await answerYesNo(page, /compensation set by the board/i, "Yes");
    await page.locator('[name="leadership_conflict_notes"]').fill("None.");
    await chooseRating(page, "Board confrontation willingness", 4);
    await next(2);

    // 2 Doctrinal Depth
    await answerYesNo(page, /affirm your doctrinal statement/i, "Yes");
    await page
      .locator('[name="gospel_presentation"]')
      .fill("E2E fixture: salvation by grace through faith in Christ alone.");
    await page.locator('[name="syncretism_practice"]').selectOption("Never");
    await answerYesNo(page, /position on marriage and sexuality/i, "No");
    await chooseRating(page, "Doctrinal clarity self score", 4);
    await next(3);

    // 3 Governance
    await page.locator('[name="independent_board_count"]').fill("3");
    await page
      .locator('[name="board_meeting_frequency"]')
      .selectOption("Quarterly");
    await answerYesNo(page, "Conflict of Interest Policy", "Yes");
    await answerYesNo(page, "Whistleblower Policy", "Yes");
    await answerYesNo(page, /formal annual review/i, "Yes");
    await answerYesNo(page, /family members of the lead leader/i, "No");
    await page
      .locator('[name="board_turnover_notes"]')
      .fill("E2E fixture: one member rotated off in 2025.");
    await next(4);

    // 4 Financial Stewardship
    await page.locator('[name="program_expense_pct"]').fill("80");
    await page.locator('[name="overhead_expense_pct"]').fill("20");
    await page
      .locator('[name="reserve_fund_level"]')
      .selectOption("3–6 months");
    await page
      .locator('[name="exec_salary_benchmark"]')
      .selectOption("At benchmark");
    await answerYesNo(page, /operated at a deficit/i, "No");
    await answerYesNo(page, /restricted funds tracked separately/i, "Yes");
    await answerYesNo(page, /used for another purpose/i, "No");
    await answerYesNo(page, /cryptocurrency or non-cash/i, "No");
    await next(5);

    // 5 Fruit & Effectiveness
    await page
      .locator('[name="primary_output_unit"]')
      .fill("Disciples trained");
    await page.locator('[name="primary_output_count"]').fill("40");
    await page
      .locator('[name="theory_of_change"]')
      .fill("E2E fixture: trained disciples start groups that train others.");
    await page
      .locator('[name="spiritual_measurement_method"]')
      .fill("E2E fixture: quarterly check-ins with each group leader.");
    await page
      .locator('[name="case_study_1"]')
      .fill("E2E fixture: one volunteer now leads three neighbourhood groups.");
    await answerYesNo(page, /independent third/i, "No");
    await chooseRating(page, "Fruit self score", 4);
    await next(6);

    // 6 External Relationships — references are fictional .test addresses.
    for (const n of [1, 2, 3]) {
      await page.locator(`[name="ref_${n}_name"]`).fill(`E2E Reference ${n}`);
      await page.locator(`[name="ref_${n}_role"]`).fill("Pastor");
      await page
        .locator(`[name="ref_${n}_email"]`)
        .fill(`e2e-ref-${n}-${state.runId}@example.test`);
      await page
        .locator(`[name="ref_${n}_relationship"]`)
        .fill("Local partner");
    }
    await answerYesNo(page, /significant negative/i, "No");
    await answerYesNo(page, /member of ECFA/i, "No");
    await next(7);

    // 7 Strategy
    for (const field of [
      "strategy_description",
      "three_year_plan",
      "funding_impact",
      "funding_reduction_response",
    ]) {
      await page
        .locator(`[name="${field}"]`)
        .fill(`E2E fixture answer for ${field.replace(/_/g, " ")}.`);
    }
    await chooseRating(page, "Strategic clarity self score", 4);
    await next(8);

    // 8 Documents & Attestation — a document uploads the moment it is chosen.
    await page
      .locator("div.space-y-2", { hasText: "Current bylaws" })
      .locator('input[type="file"]')
      .setInputFiles({
        name: "e2e-bylaws.pdf",
        mimeType: "application/pdf",
        buffer: tinyPdf("bylaws"),
      });
    await expect(page.getByText(/Uploaded: e2e-bylaws\.pdf/)).toBeVisible({
      timeout: 30_000,
    });

    await tickOption(page, "All information provided is accurate");
    await tickOption(page, "I authorize SAVE to contact the references");
    await page.locator('[name="signatory_name"]').fill("E2E Lead Leader");
    await page.locator('[name="signatory_title"]').fill("Executive Director");
    await page.getByRole("button", { name: "Submit Vetting" }).click();

    await expect(
      page.getByText(/being processed|have been submitted/i).first(),
    ).toBeVisible({ timeout: 30_000 });

    const admin = adminClient();
    const { data: vetting } = await admin
      .from("vetting_responses")
      .select(
        "submitted_at, leader_marital_status, board_confrontation_willingness, raw_data",
      )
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
    expect((vetting?.raw_data as Record<string, unknown>).ecfa_member).toBe(
      false,
    );

    const { data: documents } = await admin
      .from("documents")
      .select("document_type, reviewed, storage_path, uploaded_by")
      .eq("application_id", state.applicationId!);
    expect(documents).toHaveLength(1);
    expect(documents?.[0]?.reviewed).toBe(false);
    expect(
      documents?.[0]?.storage_path.startsWith(`${state.organizationId}/`),
    ).toBe(true);
    expect(documents?.[0]?.uploaded_by).toBeTruthy();
  });

  test("a document SAVE holds cannot be replaced, before or after review", async () => {
    const state = loadRunState();
    const admin = adminClient();
    const ministry = await signedInClient(
      state.ministry.email,
      state.ministry.password,
    );
    const bucket = "ministry-documents";

    const { data: document } = await admin
      .from("documents")
      .select("id, storage_path")
      .eq("application_id", state.applicationId!)
      .single();
    const path = document!.storage_path;
    // Every upload is stored under a path of its own.
    expect(path).toMatch(
      new RegExp(
        `^${state.organizationId}/vetting/bylaws/[0-9a-f-]{32,36}-e2e-bylaws\\.pdf$`,
      ),
    );

    const stored = async () =>
      (await admin.storage.from(bucket).download(path)).data!.text();
    const original = await stored();
    expect(original).toContain("E2E fixture: bylaws");

    const tryToReplace = async (when: string) => {
      const replacement = tinyPdf(`replacement ${when}`);
      const upsert = await ministry.storage
        .from(bucket)
        .upload(path, replacement, {
          contentType: "application/pdf",
          upsert: true,
        });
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

    await admin
      .from("documents")
      .update({ reviewed: true })
      .eq("id", document!.id);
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

    const endpoints = (await mockOpenAICalls()).map((call) => call.endpoint);
    expect(endpoints).toContain("responses.document");
    expect(endpoints).toContain("responses.search");
  });

  test("a score override outside the category's range is refused", async ({
    page,
  }) => {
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
        {
          data: {
            category: "governance",
            note: "E2E fixture: out-of-range override",
            score,
          },
        },
      );
      expect(response.status(), String(score)).toBe(400);
      expect((await response.json()).error).toMatch(
        /whole number from 0 to 15/,
      );
    }

    expect(await readScore()).toEqual(before);
  });

  test("an AI check that never answers cannot hold up scoring", async ({
    page,
  }) => {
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
    expect(evidenceBefore?.map((row) => row.source)).toEqual([
      "ecfa_search",
      "news_search",
    ]);
    const scoresBefore = await scoreCount();

    await signIn(page, state.author, `/applications/${applicationId}`);
    await stallMockOpenAI("responses.search");

    try {
      const startedAt = Date.now();
      const response = await page.request.post(
        `/api/vetting/${applicationId}/run`,
      );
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

      // ...and the evidence the earlier run recorded is still on file.
      expect(await searchEvidence()).toEqual(evidenceBefore);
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
    await expect(
      page.getByRole("button", { name: "Run assessment pipeline" }),
    ).toBeVisible();
    await expect(page.getByText("Evaluation did not finish")).toHaveCount(0);

    await page.goto("/dashboard");
    await expect(row).toBeVisible();
    await expect(page.getByText("Evaluation not run")).toHaveCount(0);
  });
});

import { randomBytes } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { completeApplication } from "./support/application";
import {
  approveAsSecondReviewer,
  listInLibrary,
  publish,
  recordApproval,
} from "./support/brief";
import { adminClient } from "./support/env";
import { BOARD_ANSWER } from "./support/fixtures";
import { loadRunState, type Identity } from "./support/identities";
import {
  answerYesNo,
  declareNoConflict,
  signIn,
  signOut,
  tickOption,
} from "./support/ui";
import { respond } from "./support/voice-alignment";

/**
 * Mobile (Pixel 7) — runs after the desktop journey, so the test ministry and
 * its records exist. Each page must render its main control without the page
 * scrolling sideways, and a screenshot of each is attached to the report.
 */

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return document.documentElement.scrollWidth - width;
  });
  expect(overflow, "page is wider than the screen").toBeLessThanOrEqual(1);
}

async function capture(page: Page, name: string) {
  await test.info().attach(name, {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
}

test.describe("mobile layout", () => {
  for (const [path, control] of [
    ["/", null],
    ["/for-ministries", null],
    ["/for-donors", null],
    ["/login", "Sign in"],
    ["/register", "Create account"],
  ] as const) {
    test(`public page ${path}`, async ({ page }) => {
      await page.goto(path);
      if (control) {
        await expect(page.getByRole("button", { name: control, exact: true })).toBeVisible();
      }
      await expectNoSidewaysScroll(page);
      await capture(page, `mobile${path === "/" ? "-home" : path.replace(/\//g, "-")}`);
    });
  }

  test("public preview, both states and every perspective, signed out", async ({ page }) => {
    // Seeded by 07-public-preview.spec.ts, which leaves the preview switched on.
    const response = await page.goto("/preview");
    expect(response?.status()).toBe(200);
    await expect(page.getByTestId("stage-card-current")).toBeVisible();
    await expect(page.getByTestId("stage-card-demo")).toBeVisible();
    await expectNoSidewaysScroll(page);
    await capture(page, "mobile-preview");

    for (const path of [
      "/preview/current/ministry",
      "/preview/current/staff",
      "/preview/current/donor",
      "/preview/demo/ministry",
      "/preview/demo/staff",
      "/preview/demo/staff?view=approval",
      "/preview/demo/donor",
      "/preview/demo/donor?view=ministry",
      // An earlier address, which now redirects.
      "/preview/donor?view=brief&slug=demonstration",
    ]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      expect(page.url()).not.toContain("/login");
      await expect(page.getByRole("navigation", { name: "Preview state" })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Viewing as" })).toBeVisible();
      await expectNoSidewaysScroll(page);
      await capture(page, `mobile${path.replace(/[/?=&]/g, "-")}`);
    }
  });

  test("ministry portal, inquiry and findings", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.ministry, "/portal");

    for (const path of ["/portal", "/portal/inquiry", "/portal/application", "/portal/findings"]) {
      await page.goto(path);
      await expect(page.getByRole("button", { name: "Sign out" }).first()).toBeAttached();
      await expectNoSidewaysScroll(page);
      await capture(page, `mobile${path.replace(/\//g, "-")}`);
    }
  });

  test("Voice Alignment respondent page", async ({ page }) => {
    // The page a reference opens from an invitation on their phone: a used
    // link still renders its "already shared" state, and a new one shows the
    // questionnaire, whose options are chosen by name.
    const state = loadRunState();
    const admin = adminClient();
    const { data } = await admin
      .from("voice_alignment_requests")
      .select("invite_token")
      .eq("application_id", state.applicationId!)
      .limit(1)
      .single();
    await page.goto(`/voice-alignment/${data!.invite_token}`);
    await expectNoSidewaysScroll(page);
    await capture(page, "mobile-voice-alignment");

    const { data: invite } = await admin
      .from("voice_alignment_requests")
      .insert({
        application_id: state.applicationId!,
        organization_id: state.organizationId!,
        request_type: "external",
        respondent_email: `e2e-mobile-reference-${state.runId}@example.test`,
        respondent_name: "E2E fixture mobile reference",
      })
      .select("id, invite_token")
      .single();
    try {
      await page.goto(`/voice-alignment/${invite!.invite_token}`);
      const question = page.getByRole("group", { name: /recommend this organization for support/ });
      await question.getByRole("radio", { name: "With some caution" }).check();
      await expect(question.getByRole("radio", { name: "With some caution" })).toBeChecked();
      await expect(question.getByRole("radio", { name: "Yes" })).not.toBeChecked();
      await expectNoSidewaysScroll(page);
      await capture(page, "mobile-voice-alignment-questionnaire");
    } finally {
      await admin.from("voice_alignment_requests").delete().eq("id", invite!.id);
    }
  });

  test("staff workspace", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${state.applicationId}`);
    await expect(page.locator("#decision")).toBeAttached();
    await expectNoSidewaysScroll(page);
    await capture(page, "mobile-staff-workspace");
  });

  test("an assessment closed by a declared conflict", async ({ page }) => {
    const state = loadRunState();
    // This reviewer declared one in stage 5.
    await signIn(page, state.reviewer, `/applications/${state.applicationId}`);
    await expect(
      page.getByText("This assessment is closed to you"),
    ).toBeVisible();
    await expectNoSidewaysScroll(page);
    await capture(page, "mobile-staff-conflict");
  });
});

/** Checks the layout and keeps a screenshot, once the page has loaded. */
async function look(page: Page, name: string) {
  await expect(page.locator("main .animate-pulse")).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await capture(page, name);
}

const EARLIER_DISPUTE = "E2E fixture: a contract dispute in 2011, since settled.";

/**
 * A ministry whose inquiry was drafted before the risk questions named a time
 * period (M-4), stored exactly as the form of that time stored it.
 */
async function createMinistryWithEarlierDraft(runId: string) {
  const admin = adminClient();
  const ministry: Identity = {
    displayName: "E2E Phone Ministry",
    email: `e2e-phone-ministry-${runId}@example.test`,
    password: `E2e-${randomBytes(12).toString("base64url")}`,
    role: "ministry",
  };
  const name = `E2E Phone Ministry ${runId}`;
  const { data: user } = await admin.auth.admin.createUser({
    email: ministry.email,
    email_confirm: true,
    password: ministry.password,
  });
  const { data: organization } = await admin
    .from("organizations")
    .insert({
      ein: `99-${String(Date.now()).slice(-7)}`,
      entity_type: "501c3",
      geographic_scope: ["National"],
      legal_name: name,
      primary_focus: ["Discipleship"],
      state_of_incorporation: "Minnesota",
      status: "inquiry_submitted",
      website_url: "https://example.org",
      year_founded: 1990,
    })
    .select("id")
    .single();
  await admin.from("profiles").insert({
    id: user.user!.id,
    organization_id: organization!.id,
    role: "ministry",
  });
  const { data: application } = await admin
    .from("applications")
    .insert({ organization_id: organization!.id, status: "inquiry_submitted" })
    .select("id")
    .single();
  const { error } = await admin.from("inquiry_responses").insert({
    annual_reach: 240,
    annual_revenue_range: "Under $100K",
    application_id: application!.id,
    audit_level: "No audit",
    baptism_position: "Believer baptism only",
    board_approved_budget: true,
    board_compensated: false,
    board_size: 5,
    denomination: "Non-denominational",
    files_990: true,
    financial_investigation: false,
    funding_rationale: "E2E fixture: train more volunteer leaders.",
    funding_sources: ["Individual donors"],
    gospel_clarity: "Faith alone in Christ alone",
    has_references: true,
    key_metric: "E2E fixture: groups started",
    lead_name: "E2E Lead Leader",
    legal_action: true,
    moral_failure: false,
    ordination_status: "Not ordained",
    raw_data: {
      answer_form: "explicit-answers-v1",
      board_compensated: "None compensated",
      countries: [],
      doctrinal_statement_public: false,
      files_990: "Yes",
    },
    referral_source: "Conference",
    scripture_position: "Inerrant",
    theological_education: "Certificate",
    years_in_role: 6,
  });
  expect(error).toBeNull();

  return {
    applicationId: application!.id as string,
    ministry,
    name,
    organizationId: organization!.id as string,
  };
}

test.describe.serial("the whole journey on a phone", () => {
  // A phone somewhere the date is not the date in UTC, whenever this runs.
  test.use({
    timezoneId:
      new Date().getUTCHours() < 12 ? "Etc/GMT+12" : "Pacific/Kiritimati",
  });

  let journey: Awaited<ReturnType<typeof createMinistryWithEarlierDraft>>;

  const inquiry = async () =>
    (
      await adminClient()
        .from("inquiry_responses")
        .select("annual_reach, legal_action, raw_data, submitted_at")
        .eq("application_id", journey.applicationId)
        .single()
    ).data!;
  const flagCodes = async () =>
    (
      (
        await adminClient()
          .from("risk_flags")
          .select("flag_code, severity")
          .eq("application_id", journey.applicationId)
          .eq("category", "disclosure")
      ).data ?? []
    ).map((flag) => `${flag.severity}: ${flag.flag_code}`);
  const status = async () =>
    (
      await adminClient()
        .from("applications")
        .select("status")
        .eq("id", journey.applicationId)
        .single()
    ).data?.status;

  test("an inquiry drafted under the earlier risk wording keeps every answer", async ({
    page,
  }) => {
    journey = await createMinistryWithEarlierDraft(loadRunState().runId);
    await signIn(page, journey.ministry, "/portal/inquiry");

    for (const step of [1, 2, 3, 4, 5]) {
      await expect(page.getByText(new RegExp(`Step ${step} of 6`))).toBeVisible();
      await look(page, `phone-inquiry-${step}`);
      await page.getByRole("button", { name: "Next", exact: true }).click();
    }

    // The answers are shown as given. The ministry may confirm them for the
    // last five years, and nothing does that for it.
    await expect(page.getByText(/Step 6 of 6/)).toBeVisible();
    await expect(
      page.getByText(/before they named a\s+time period/),
    ).toBeVisible();
    await expect(
      page.getByLabel("These three answers are right for the last five years."),
    ).not.toBeChecked();
    await tickOption(page, "All information provided is accurate");
    await tickOption(page, "I understand that SAVE will contact references");
    await page.getByRole("button", { name: "Submit Inquiry" }).click();
    await expect(page.getByText(/^Explain your Yes answer/)).toBeVisible();
    await page.locator('[name="legal_action_details"]').fill(EARLIER_DISPUTE);
    await look(page, "phone-inquiry-6");
    await page.getByRole("button", { name: "Submit Inquiry" }).click();
    await expect(page.getByText(/submitted/i).first()).toBeVisible({
      timeout: 30_000,
    });

    const submitted = await inquiry();
    expect(submitted).toMatchObject({ annual_reach: 240, legal_action: true });
    expect(submitted.submitted_at).not.toBeNull();
    expect(submitted.raw_data).toMatchObject({
      legal_action_details: EARLIER_DISPUTE,
      risk_answers_earlier_wording: {
        financial_investigation: false,
        legal_action: true,
        moral_failure: false,
      },
    });
    expect(submitted.raw_data).not.toHaveProperty("risk_wording");
    expect(await flagCodes()).toEqual([
      "medium: disclosed_legal_action_earlier_wording",
    ]);

    // Read back later, an earlier answer never stands under the new question.
    await page.goto("/portal/inquiry");
    await expect(
      page.getByText("Legal action (answered before this question named a time period)"),
    ).toBeVisible();
    await expect(page.getByText(/in the last five years\?/)).toHaveCount(0);
    await look(page, "phone-inquiry-submitted");
  });

  test("a changed answer never replaces what was disclosed first", async ({
    page,
  }) => {
    const state = loadRunState();
    const request = "E2E fixture: please say when this ended.";
    await signIn(page, state.author, `/applications/${journey.applicationId}`);
    const decision = page.locator("#decision");
    await decision.getByRole("button", { name: "Request more information" }).click();
    await decision
      .getByLabel("What information SAVE needs")
      .fill("E2E fixture: when the dispute ended.");
    await decision.getByLabel(/What to show the ministry/).fill(request);
    await expectNoSidewaysScroll(page);
    await decision.getByRole("button", { name: "Send request" }).click();
    await expect.poll(status, { timeout: 20_000 }).toBe("more_info_requested");
    await signOut(page);

    // The question the ministry now sees names five years, so No is its answer.
    await signIn(page, journey.ministry, "/portal");
    await expect(page.getByText(request)).toBeVisible();
    await page.getByRole("link", { name: "Update your inquiry" }).click();
    for (const step of [1, 2, 3, 4, 5]) {
      await expect(page.getByText(new RegExp(`Step ${step} of 6`))).toBeVisible();
      await page.getByRole("button", { name: "Next", exact: true }).click();
    }
    await answerYesNo(page, /any legal action in the last five years/, "No");
    await look(page, "phone-inquiry-reopened");
    await page.getByRole("button", { name: "Submit Inquiry" }).click();
    await expect.poll(status, { timeout: 30_000 }).toBe("inquiry_submitted");

    expect(await inquiry()).toMatchObject({
      legal_action: false,
      raw_data: {
        legal_action_details: EARLIER_DISPUTE,
        risk_answers_earlier_wording: { legal_action: true },
      },
    });
    await page.goto("/portal/inquiry");
    await expect(
      page.getByText(/any legal action in the last five years\?/),
    ).toBeVisible();
    await expect(
      page.getByText("Moral failure (answered before this question named a time period)"),
    ).toBeVisible();
  });

  test("staff read and approve the inquiry", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.author, `/applications/${journey.applicationId}`);
    for (const label of [
      "Legal action (last five years)",
      "Legal action (earlier wording, no time period)",
      "Legal action: explanation given with an earlier Yes",
    ]) {
      await expect(page.getByText(label)).toBeVisible();
    }
    await expect(page.getByText(EARLIER_DISPUTE)).toBeVisible();
    await expect(
      page.locator("#flags").getByText(/earlier wording that gave no time period/),
    ).toBeVisible();
    await look(page, "phone-staff-inquiry");

    const decision = page.locator("#decision");
    await decision.getByRole("button", { name: "Approve inquiry" }).click();
    await declareNoConflict(decision, "assessment_lead");
    await expectNoSidewaysScroll(page);
    await decision
      .getByRole("button", { name: "Approve and open the assessment" })
      .click();
    await expect.poll(status, { timeout: 20_000 }).toBe("inquiry_approved");
  });

  test("the ministry completes the application", async ({ page }) => {
    await signIn(page, journey.ministry, "/portal");
    await look(page, "phone-portal");
    await page.getByRole("link", { name: "Open Complete Application" }).click();
    await completeApplication(page, {
      onStep: (step) => look(page, `phone-application-${step}`),
      reconfirmRisk: true,
      runId: loadRunState().runId,
    });

    // The five-year answers are kept beside the earlier ones, not over them.
    const { data: vetting } = await adminClient()
      .from("vetting_responses")
      .select("attestation_signed_at, raw_data")
      .eq("application_id", journey.applicationId)
      .single();
    expect(vetting?.raw_data).toMatchObject({
      recent_financial_investigation: false,
      recent_legal_action: false,
      recent_moral_failure: false,
    });
    expect((await inquiry()).raw_data).toMatchObject({
      risk_answers_earlier_wording: { legal_action: true },
    });
    // Signed on the signer's own date, not the date in UTC.
    expect(vetting?.attestation_signed_at?.slice(0, 10)).toBe(
      await page.evaluate(() => new Date().toLocaleDateString("sv-SE")),
    );

    await expect
      .poll(status, { intervals: [2_000], timeout: 90_000 })
      .toBe("under_review");
    // What the ministry disclosed at first is still there for a reviewer.
    expect(await flagCodes()).toEqual([
      "medium: disclosed_legal_action_earlier_wording",
    ]);

    await page.goto("/portal/application");
    await expect(page.getByText(/now read-only/)).toBeVisible();
    await look(page, "phone-application-submitted");
    await page.goto("/portal/documents");
    await look(page, "phone-documents");
  });

  test("a board member answers in confidence", async ({ page }) => {
    const { data: invite } = await adminClient()
      .from("voice_alignment_requests")
      .insert({
        application_id: journey.applicationId,
        organization_id: journey.organizationId,
        request_type: "internal",
        respondent_email: `e2e-phone-board-${loadRunState().runId}@example.test`,
        respondent_name: "E2E fixture board member",
      })
      .select("invite_token")
      .single();
    await respond(page, invite!.invite_token, "internal", {
      beforeSubmit: () => look(page, "phone-board-member"),
      onBoard: true,
    });
  });

  test("staff work through the assessment and draft the Brief", async ({ page }) => {
    const state = loadRunState();
    const { applicationId } = journey;
    await signIn(page, state.author, `/applications/${applicationId}/voice-alignment`);
    await page.getByRole("button", { name: "Show individual answers" }).click();
    await expect(page.getByText(BOARD_ANSWER)).toBeVisible();
    await look(page, "phone-staff-voice-alignment");

    await page.goto(`/applications/${applicationId}`);
    await expect(
      page.getByRole("heading", { name: "Questions for this conversation" }),
    ).toBeVisible();
    await look(page, "phone-staff-assessment");

    await page.goto(`/applications/${applicationId}/brief`);
    await page.getByLabel("Headline").fill("E2E fixture brief: read on a phone");
    await page
      .getByLabel("Ministry description")
      .fill("E2E fixture: a test ministry assessed from start to finish on a phone.");
    await page
      .getByLabel("Recommendation level")
      .selectOption("Recommended with Conditions");
    await page.getByPlaceholder("Commendation 1").fill("E2E: patient discipleship");
    await page.getByPlaceholder("Caution 1").fill("E2E: small independent board");
    await declareNoConflict(page, "brief_author");
    await look(page, "phone-brief-editor");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible({ timeout: 20_000 });
  });

  test("a second reviewer approves, and SAVE decides and publishes", async ({ page }) => {
    const state = loadRunState();
    const { applicationId } = journey;
    await signIn(page, state.reviewer, `/applications/${applicationId}/brief/review`);
    await look(page, "phone-brief-review");
    await approveAsSecondReviewer(page, applicationId);
    await signOut(page);

    await signIn(page, state.author, `/applications/${applicationId}`);
    await recordApproval(page);
    await publish(page, applicationId);
    await listInLibrary(page, applicationId);
  });

  test("a donor finds the ministry and reads its Brief", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.donor, "/donors");
    await expect(page.getByText(journey.name).first()).toBeVisible();
    await look(page, "phone-donor-library");

    await page.getByRole("link", { name: "Read the Brief →" }).first().click();
    await expect(
      page.getByRole("heading", { level: 1, name: journey.name }),
    ).toBeVisible();
    await expect(
      page.getByText(/^An AI-assisted search of public news sources/),
    ).toBeVisible();
    await look(page, "phone-donor-brief");
    await page.goto(page.url().replace("/donors/", "/brief/"));
    await expect(page.locator("[data-brief-summary]")).toBeVisible();
    await look(page, "phone-public-summary");
    await page.getByRole("link", { name: "Read the full Brief" }).click();
    await expect(page.locator("[data-save-brief]")).toBeVisible();
    const html = await (await page.request.get(page.url())).text();
    for (const internal of [BOARD_ANSWER, EARLIER_DISPUTE, "disclosed_legal_action"]) {
      expect(html).not.toContain(internal);
    }
  });
});

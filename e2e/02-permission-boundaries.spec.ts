import { expect, test } from "@playwright/test";

import { adminClient, signedInClient } from "./support/env";
import { loadRunState } from "./support/identities";
import { signIn } from "./support/ui";

/**
 * Stage 2 — the submitted ministry tries to go around the app. These checks
 * talk to the database and the API directly with the ministry's own session
 * and the public anon key, which is exactly what anyone holding a session can
 * do from a browser console. Every refusal is confirmed against the stored
 * row, not only the error.
 */
// Not serial: each check stands alone, so one hole does not hide the others.
test.describe("permission boundaries", () => {
  test("a ministry cannot approve itself or touch SAVE's fields", async () => {
    const state = loadRunState();
    const ministry = await signedInClient(state.ministry.email, state.ministry.password);
    const admin = adminClient();

    const approve = await ministry
      .from("applications")
      .update({ status: "approved", decision: "approved" })
      .eq("id", state.applicationId!)
      .select("id");
    expect(approve.error, "self-approval must be refused").not.toBeNull();

    const publish = await ministry
      .from("organizations")
      .update({ library_visible: true })
      .eq("id", state.organizationId!)
      .select("id");
    expect(publish.error, "self-publication must be refused").not.toBeNull();

    const notes = await ministry
      .from("organizations")
      .update({ notes: "set by the ministry" })
      .eq("id", state.organizationId!)
      .select("id");
    expect(notes.error, "internal notes are SAVE's").not.toBeNull();

    const { data: application } = await admin
      .from("applications")
      .select("status, decision")
      .eq("id", state.applicationId!)
      .single();
    expect(application?.status).toBe("inquiry_submitted");
    expect(application?.decision).toBeNull();

    const { data: organization } = await admin
      .from("organizations")
      .select("library_visible, notes")
      .eq("id", state.organizationId!)
      .single();
    expect(organization?.library_visible).toBe(false);
    expect(organization?.notes).toBeNull();
  });

  test("a submitted inquiry cannot be edited or deleted behind the form", async () => {
    const state = loadRunState();
    const ministry = await signedInClient(state.ministry.email, state.ministry.password);
    const admin = adminClient();

    const edit = await ministry
      .from("inquiry_responses")
      .update({ lead_name: "Rewritten after submission" })
      .eq("application_id", state.applicationId!)
      .select("application_id");
    // RLS hides rows it will not let you update, so this is "0 rows", not an error.
    expect(edit.data ?? []).toHaveLength(0);

    const rename = await ministry
      .from("organizations")
      .update({ legal_name: "Renamed after submission" })
      .eq("id", state.organizationId!)
      .select("id");
    expect(rename.error, "identity is locked after submission").not.toBeNull();

    const removeAnswers = await ministry
      .from("inquiry_responses")
      .delete()
      .eq("application_id", state.applicationId!)
      .select("application_id");
    expect(removeAnswers.data ?? []).toHaveLength(0);

    const removeApplication = await ministry
      .from("applications")
      .delete()
      .eq("id", state.applicationId!)
      .select("id");
    expect(removeApplication.data ?? []).toHaveLength(0);

    const { data: inquiry } = await admin
      .from("inquiry_responses")
      .select("lead_name, submitted_at")
      .eq("application_id", state.applicationId!)
      .single();
    expect(inquiry?.lead_name).toBe("E2E Lead Leader");
    expect(inquiry?.submitted_at).not.toBeNull();

    const { data: organization } = await admin
      .from("organizations")
      .select("legal_name")
      .eq("id", state.organizationId!)
      .single();
    expect(organization?.legal_name).toBe(state.ministry.organizationName);
  });

  test("a ministry cannot start the Complete Application before approval", async () => {
    const state = loadRunState();
    const ministry = await signedInClient(state.ministry.email, state.ministry.password);

    const early = await ministry
      .from("vetting_responses")
      .insert({ application_id: state.applicationId! });
    expect(early.error).not.toBeNull();

    const skip = await ministry
      .from("applications")
      .update({ status: "vetting_submitted" })
      .eq("id", state.applicationId!)
      .select("id");
    expect(skip.error).not.toBeNull();
  });

  test("documents stay inside the ministry's own folder and arrive unreviewed", async () => {
    const state = loadRunState();
    const ministry = await signedInClient(state.ministry.email, state.ministry.password);

    const otherFolder = await ministry.from("documents").insert({
      application_id: state.applicationId!,
      document_type: "other",
      file_name: "theirs.pdf",
      storage_path: `${state.otherMinistry.organizationId}/documents/other/theirs.pdf`,
    });
    expect(otherFolder.error, "another organisation's path").not.toBeNull();

    const traversal = await ministry.from("documents").insert({
      application_id: state.applicationId!,
      document_type: "other",
      file_name: "theirs.pdf",
      storage_path: `${state.organizationId}/../${state.otherMinistry.organizationId}/theirs.pdf`,
    });
    expect(traversal.error, "path traversal").not.toBeNull();

    const preReviewed = await ministry.from("documents").insert({
      application_id: state.applicationId!,
      document_type: "other",
      file_name: "mine.pdf",
      storage_path: `${state.organizationId}/documents/other/mine.pdf`,
      reviewed: true,
    });
    expect(preReviewed.error, "a ministry cannot mark its own evidence reviewed").not.toBeNull();

    const { count } = await adminClient()
      .from("documents")
      .select("id", { count: "exact", head: true })
      .eq("application_id", state.applicationId!);
    expect(count ?? 0).toBe(0);
  });

  test("one ministry cannot see another ministry's records", async () => {
    const state = loadRunState();
    const ministry = await signedInClient(state.ministry.email, state.ministry.password);

    const { data: applications } = await ministry
      .from("applications")
      .select("id")
      .eq("id", state.otherMinistry.applicationId!);
    expect(applications ?? []).toHaveLength(0);

    const { data: organizations } = await ministry
      .from("organizations")
      .select("id")
      .eq("id", state.otherMinistry.organizationId!);
    expect(organizations ?? []).toHaveLength(0);
  });

  test("a donor cannot read applications or answers", async () => {
    const state = loadRunState();
    const donor = await signedInClient(state.donor.email, state.donor.password);

    const { data: applications } = await donor.from("applications").select("id");
    expect(applications ?? []).toHaveLength(0);

    const { data: answers } = await donor.from("inquiry_responses").select("application_id");
    expect(answers ?? []).toHaveLength(0);
  });

  test("a reviewer cannot write a donor brief directly", async () => {
    const state = loadRunState();
    const reviewer = await signedInClient(state.reviewer.email, state.reviewer.password);

    const forged = await reviewer.from("donor_briefs").insert({
      application_id: state.applicationId!,
      published: true,
      approved_by: state.reviewer.userId,
      approved_at: new Date().toISOString(),
    });
    expect(forged.error).not.toBeNull();

    const { count } = await adminClient()
      .from("donor_briefs")
      .select("id", { count: "exact", head: true })
      .eq("application_id", state.applicationId!);
    expect(count ?? 0).toBe(0);
  });

  test("only SAVE staff read an assessment's flags, scores and checks", async () => {
    // The flag a Yes to a risk question raises is internal (M-4), and these
    // rows carry reviewers' notes. The ministry sees what SAVE shares with it.
    const state = loadRunState();
    const admin = adminClient();
    const application = { application_id: state.applicationId! };
    const add = async (table: string, row: Record<string, unknown>) => {
      const { data, error } = await admin.from(table).insert(row).select("id").single();
      expect(error, table).toBeNull();
      return [table, data!.id as string] as const;
    };
    const score = await add("scores", application);
    const rows = [
      await add("score_components", {
        awarded_points: 1,
        category: "fruit",
        criterion: "E2E fixture",
        max_points: 1,
        score_id: score[1],
      }),
      score,
      await add("external_checks", { ...application, source: "website", status: "pass" }),
      await add("risk_flags", {
        ...application,
        category: "disclosure",
        description: "E2E fixture",
        flag_code: "e2e_fixture",
        severity: "medium",
      }),
    ];

    try {
      for (const [who, visible] of [
        [state.author, 1],
        [state.reviewer, 1],
        [state.ministry, 0],
        [state.donor, 0],
      ] as const) {
        const session = await signedInClient(who.email, who.password);

        for (const [table, id] of rows) {
          const { data } = await session.from(table).select("id").eq("id", id);
          expect(data ?? [], `${who.displayName} read ${table}`).toHaveLength(visible);
        }
      }
    } finally {
      for (const [table, id] of rows) {
        await admin.from(table).delete().eq("id", id);
      }
    }
  });

  test("no session reads or changes an individual Voice Alignment response", async () => {
    // Board members answer in confidence (M-6). SAVE's server decides who
    // reads an answer, so the table is closed to every session, staff included.
    const state = loadRunState();
    const admin = adminClient();
    const respondent = {
      application_id: state.applicationId!,
      organization_id: state.organizationId!,
      request_type: "internal",
      respondent_email: `e2e-board-${state.runId}@example.test`,
      respondent_name: "E2E fixture board member",
    };
    const { data: invite } = await admin
      .from("voice_alignment_requests")
      .insert(respondent)
      .select("id")
      .single();
    const answer = {
      ...respondent,
      board_oversight_explanation: "E2E fixture: we are rarely asked.",
      board_oversight_rating: 2,
      is_board_member: true,
      request_id: invite!.id,
    };

    try {
      // The database keeps a board answer to a board member, and whole.
      for (const [reason, change] of Object.entries({
        "a rating from someone not on the board": { is_board_member: false },
        "a rating outside 1 to 5": { board_oversight_rating: 6 },
        "a rating without an explanation": { board_oversight_explanation: " " },
        "a board member without a rating": { board_oversight_rating: null },
        "a board answer from outside the ministry": { request_type: "external" },
      })) {
        const refused = await admin
          .from("voice_alignment_responses")
          .insert({ ...answer, ...change });
        expect(refused.error?.message, reason).toMatch(/board_oversight_check/);
      }

      const { data: stored, error } = await admin
        .from("voice_alignment_responses")
        .insert(answer)
        .select("id")
        .single();
      expect(error).toBeNull();

      for (const who of [state.author, state.reviewer, state.ministry, state.donor]) {
        const session = await signedInClient(who.email, who.password);
        const table = () => session.from("voice_alignment_responses");
        const read = await table().select("id").eq("id", stored!.id);
        expect(read.data ?? [], `${who.displayName} read it`).toHaveLength(0);
        const changed = await table()
          .update({ board_oversight_rating: 5 })
          .eq("id", stored!.id)
          .select("id");
        expect(changed.data ?? [], `${who.displayName} changed it`).toHaveLength(0);
        const removed = await table().delete().eq("id", stored!.id).select("id");
        expect(removed.data ?? [], `${who.displayName} removed it`).toHaveLength(0);
      }

      const { data: kept } = await admin
        .from("voice_alignment_responses")
        .select("board_oversight_rating")
        .eq("id", stored!.id)
        .single();
      expect(kept?.board_oversight_rating).toBe(2);
    } finally {
      // Its response goes with it, so stage 4 counts only its own invitations.
      await admin.from("voice_alignment_requests").delete().eq("id", invite!.id);
    }
  });

  test("a Voice Alignment link stops working when it expires", async ({
    page,
    request,
  }) => {
    // Kept on the second fixture ministry, so the journey's own invitations
    // (counted in stage 4) are untouched.
    const state = loadRunState();
    const admin = adminClient();
    const invite = async (expiresAt?: string) => {
      const { data, error } = await admin
        .from("voice_alignment_requests")
        .insert({
          application_id: state.otherMinistry.applicationId!,
          organization_id: state.otherMinistry.organizationId!,
          request_type: "external",
          respondent_email: `e2e-expiry-${state.runId}@example.test`,
          respondent_name: "E2E Expiry Respondent",
          ...(expiresAt ? { expires_at: expiresAt } : {}),
        })
        .select("id, invite_token, created_at, expires_at")
        .single();
      expect(error).toBeNull();
      return data!;
    };

    // A new invitation is valid for 30 days.
    const fresh = await invite();
    const lifetimeDays =
      (Date.parse(fresh.expires_at) - Date.parse(fresh.created_at)) /
      86_400_000;
    expect(lifetimeDays).toBeCloseTo(30, 1);

    const expired = await invite(new Date(Date.now() - 60_000).toISOString());

    // The page says so, and shows neither the form nor whom it was about.
    await page.goto(`/voice-alignment/${expired.invite_token}`);
    await expect(
      page.getByRole("heading", { name: "This invitation has expired" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Share Your Perspective" }),
    ).toHaveCount(0);
    await expect(
      page.getByText(`E2E Other Ministry ${state.runId}`),
    ).toHaveCount(0);

    // The API refuses it.
    const response = await request.post(
      `/api/voice-alignment/${expired.invite_token}/response`,
      {
        data: {
          concernsInconsistencies: "E2E fixture: none observed.",
          orgLeaderDescription: "E2E fixture: a steady presence.",
          positiveObservations: "E2E fixture: follow-through on commitments.",
          relationship: "Local pastor",
          respondentEmail: `e2e-expiry-${state.runId}@example.test`,
          respondentName: "E2E Expiry Respondent",
          supportRecommendation: "Yes",
          yearsContextKnown: "Four years",
        },
      },
    );
    expect(response.status()).toBe(410);

    // So does the database, whichever path a response takes.
    const direct = await admin.from("voice_alignment_responses").insert({
      application_id: state.otherMinistry.applicationId!,
      organization_id: state.otherMinistry.organizationId!,
      request_id: expired.id,
      request_type: "external",
      respondent_email: `e2e-expiry-${state.runId}@example.test`,
      respondent_name: "E2E Expiry Respondent",
    });
    expect(direct.error?.message).toMatch(/has expired/);

    const { count } = await admin
      .from("voice_alignment_responses")
      .select("id", { count: "exact", head: true })
      .eq("request_id", expired.id);
    expect(count ?? 0).toBe(0);

    const { data: stored } = await admin
      .from("voice_alignment_requests")
      .select("status")
      .eq("id", expired.id)
      .single();
    expect(stored?.status).toBe("pending");
  });

  test("server endpoints refuse anonymous callers and ministries", async ({
    page,
    request,
  }) => {
    const state = loadRunState();

    const anonymousRun = await request.post(`/api/vetting/${state.applicationId}/run`);
    expect(anonymousRun.status()).toBe(401);

    const forgedToken = await request.post(`/api/vetting/${state.applicationId}/run`, {
      headers: { "x-save-background-token": "0".repeat(64) },
    });
    expect(forgedToken.status()).toBe(401);

    const anonymousSummary = await request.post(
      `/api/applications/${state.applicationId}/ai-summary`,
    );
    expect(anonymousSummary.status()).toBe(401);

    const anonymousBrief = await request.post("/api/brief", {
      data: { application_id: state.applicationId },
    });
    expect(anonymousBrief.status()).toBe(401);

    for (const removed of ["/api/score", "/api/scoring"]) {
      const response = await request.post(removed, { data: {} });
      expect(response.status(), removed).toBe(404);
    }

    // Staff routes refuse before they read the request: 401 without a
    // session, 403 for a session that is not staff, never a 400.
    const staffRoutes = [
      `/api/applications/${state.applicationId}/notes`,
      `/api/applications/${state.applicationId}/inquiry-decision`,
      `/api/applications/${state.applicationId}/status`,
      `/api/applications/${state.applicationId}/scores/override`,
      `/api/applications/${state.applicationId}/voice-alignment/requests`,
      `/api/organizations/${state.organizationId}/library-visibility`,
      "/api/profile/display-name",
    ];

    for (const path of staffRoutes) {
      const response = await request.post(path, { data: {} });
      expect(response.status(), path).toBe(401);
      expect(await response.json(), path).toEqual({ error: "Unauthorized" });
    }

    // A ministry session is a real session, but not a staff one.
    await signIn(page, state.ministry, "/portal");
    const ministryRun = await page.request.post(
      `/api/vetting/${state.applicationId}/run`,
    );
    expect(ministryRun.status()).toBe(403);

    const ministryApprove = await page.request.post("/api/brief/approve", {
      data: { application_id: state.applicationId, approve: true },
    });
    expect(ministryApprove.status()).toBe(403);

    for (const path of staffRoutes) {
      const response = await page.request.post(path, {
        data: { action: "approve", note: "set by the ministry", visible: true },
      });
      expect(response.status(), path).toBe(403);
    }

    // Nothing the ministry sent was acted on.
    const admin = adminClient();
    const { data: application } = await admin
      .from("applications")
      .select("status")
      .eq("id", state.applicationId!)
      .single();
    expect(application?.status).toBe("inquiry_submitted");
    const { count: notes } = await admin
      .from("reviewer_notes")
      .select("id", { count: "exact", head: true })
      .eq("application_id", state.applicationId!);
    expect(notes ?? 0).toBe(0);
  });

  test("staff cannot switch into a ministry's portal", async ({
    baseURL,
    page,
  }) => {
    const state = loadRunState();

    for (const staff of [state.author, state.reviewer]) {
      await page.context().clearCookies();
      await signIn(page, staff, "/dashboard");
      const picker = page.getByLabel("Select preview mode");
      // Staff look at the donor library as a donor sees it; there is no
      // ministry view (its sample ministry was removed).
      await expect(picker.locator("option")).toHaveText(["Admin", "Donor"]);

      // A "ministry" view mode left in the cookie, or set by hand, is
      // ignored: the portal sends staff back to their workspace.
      await page.context().addCookies([
        { name: "save_view_mode", url: baseURL!, value: "ministry" },
      ]);
      await page.goto("/portal");
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(picker).toHaveValue("admin");
    }
  });

  test("sign-in never redirects off the site", async ({ page }) => {
    const state = loadRunState();
    await page.goto(
      `/login?redirectTo=${encodeURIComponent("https://evil.example/steal")}`,
    );
    await page.locator("#email").fill(state.ministry.email);
    await page.locator("#password").fill(state.ministry.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
      timeout: 30_000,
    });
    expect(new URL(page.url()).hostname).toBe("127.0.0.1");
  });

  test("responses carry baseline security headers", async ({ request }) => {
    const response = await request.get("/login");
    const headers = response.headers();
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-powered-by"]).toBeUndefined();
  });
});

import { randomBytes } from "node:crypto";

import { expect, test } from "@playwright/test";

import { adminClient, signedInClient } from "./support/env";
import { loadRunState, type Identity } from "./support/identities";
import { signIn } from "./support/ui";

/**
 * Stage 11 — what SAVE writes about a ministry stays with SAVE, and a
 * disclosed risk is always explained (USA-381).
 *
 * The ministry asks the database directly with its own session, as anyone who
 * is signed in can, and its pages are read as its browser receives them. Every
 * column, role and wording is covered in
 * supabase/tests/ministry-confidentiality.test.sql.
 */
const NOTE = "E2E fixture: a note for SAVE's reviewers only.";
const EXPLANATION = "E2E fixture: a contract dispute in 2024, since settled.";

/** A ministry with an open inquiry, a document, and SAVE's notes on both. */
async function createMinistry() {
  const admin = adminClient();
  const { reviewer } = loadRunState();
  const tag = randomBytes(4).toString("hex");
  const ministry: Identity = {
    displayName: "E2E Noted Ministry",
    email: `e2e-noted-ministry-${tag}@example.test`,
    password: `E2e-${randomBytes(12).toString("base64url")}`,
    role: "ministry",
  };
  const { data: user } = await admin.auth.admin.createUser({
    email: ministry.email,
    email_confirm: true,
    password: ministry.password,
  });
  const { data: organization } = await admin
    .from("organizations")
    .insert({
      assigned_reviewer_id: reviewer.userId,
      legal_name: `E2E Noted Ministry ${tag}`,
      notes: NOTE,
      status: "inquiry_submitted",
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
    .insert({
      ai_summary: NOTE,
      organization_id: organization!.id,
      relational_diligence_exception: NOTE,
      status: "inquiry_submitted",
    })
    .select("id")
    .single();
  const applicationId = application!.id as string;
  const { error: inquiryError } = await admin.from("inquiry_responses").insert({
    application_id: applicationId,
    lead_name: "E2E Lead Leader",
    legal_action: true,
    raw_data: {},
  });
  const { error: documentError } = await admin.from("documents").insert({
    application_id: applicationId,
    document_type: "Annual budget",
    file_name: "e2e-budget.pdf",
    review_notes: NOTE,
    reviewer_id: reviewer.userId,
    storage_path: `${organization!.id}/documents/annual-budget/e2e-budget.pdf`,
  });
  expect(inquiryError ?? documentError).toBeNull();
  return { applicationId, ministry, reviewerId: reviewer.userId! };
}

test.describe("SAVE's notes and a ministry's disclosures", () => {
  let made: Awaited<ReturnType<typeof createMinistry>>;

  test.beforeAll(async () => {
    made = await createMinistry();
  });

  for (const [table, open, closed] of [
    [
      "applications",
      "id, status, updated_at",
      ["ai_summary", "relational_diligence_exception", "decision_actor_name"],
    ],
    [
      "documents",
      "id, document_type, file_name, reviewed",
      ["review_notes", "reviewer_id", "reviewer_actor_name"],
    ],
    [
      "organizations",
      "id, legal_name, status",
      ["notes", "assigned_reviewer_id", "library_visible"],
    ],
  ] as const) {
    test(`a ministry reads its own ${table}, without SAVE's part`, async () => {
      const session = await signedInClient(made.ministry);
      const own = await session.from(table).select(open);
      expect(own.error).toBeNull();
      expect(own.data).toHaveLength(1);

      for (const column of [...closed, "*"]) {
        const refused = await session.from(table).select(column);
        expect(refused.error?.code, `${table}.${column}`).toBe("42501");
      }

      // Nor can it guess at one by asking which rows match.
      const guess = await session
        .from(table)
        .select("id")
        .not(closed[0], "is", null);
      expect(guess.error?.code).toBe("42501");
    });
  }

  test("a ministry's pages carry nothing SAVE wrote for itself", async ({
    page,
  }) => {
    await signIn(page, made.ministry);

    for (const address of [
      "/portal",
      "/portal/documents",
      "/portal/inquiry",
      "/portal/findings",
    ]) {
      const response = await page.request.get(address);
      const html = await response.text();
      expect(response.status(), address).toBe(200);
      expect(html, address).not.toContain(NOTE);
      expect(html, address).not.toContain("reviewers only");
      expect(html, address).not.toContain(made.reviewerId);
    }
  });

  test("a Yes to a risk question cannot be submitted without an explanation", async () => {
    const session = await signedInClient(made.ministry);
    const submit = (explanation: string | null) =>
      session
        .from("inquiry_responses")
        .update({
          raw_data: { legal_action_details: explanation },
          submitted_at: new Date().toISOString(),
        })
        .eq("application_id", made.applicationId)
        .select("submitted_at");

    for (const explanation of [null, "", "   ", "Settled."]) {
      const refused = await submit(explanation);
      expect(refused.error?.code, `explained as "${explanation}"`).toBe(
        "PT400",
      );
      expect(refused.error?.message).toMatch(/explain your Yes answer/);
    }

    const stored = async () =>
      (
        await adminClient()
          .from("inquiry_responses")
          .select("submitted_at, raw_data")
          .eq("application_id", made.applicationId)
          .single()
      ).data;
    expect(await stored()).toEqual({ raw_data: {}, submitted_at: null });

    const accepted = await submit(EXPLANATION);
    expect(accepted.error).toBeNull();
    expect((await stored())?.raw_data).toEqual({
      legal_action_details: EXPLANATION,
    });
  });
});

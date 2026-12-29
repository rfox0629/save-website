import { expect, type Page } from "@playwright/test";

import { tinyPdf } from "./fixtures";
import { answerYesNo, chooseRating, tickOption } from "./ui";

/** What the ministry says has changed since its inquiry. */
export const INQUIRY_CHANGE =
  "E2E fixture: the board now has six members, not five.";

async function uploadDocument(
  page: Page,
  label: string | RegExp,
  name: string,
) {
  await page.getByLabel(label).setInputFiles({
    buffer: tinyPdf(name),
    mimeType: "application/pdf",
    name: `e2e-${name}.pdf`,
  });
  await expect(page.getByText(`Uploaded: e2e-${name}.pdf`)).toBeVisible({
    timeout: 30_000,
  });
}

/**
 * Walks the eight steps of the Complete Application the way a ministry does,
 * and submits it. Desktop and mobile share the walk, so both answer every
 * question. The ministry's inquiry must say 240 people reached and name
 * "E2E Lead Leader".
 */
export async function completeApplication(
  page: Page,
  {
    onStep = async () => {},
    reconfirmRisk = false,
    runId,
  }: {
    /** Runs when a step is filled in, before it is saved. */
    onStep?: (step: number) => Promise<void>;
    /** The inquiry's risk answers used the earlier wording: asked again. */
    reconfirmRisk?: boolean;
    runId: string;
  },
) {
  const next = page.getByRole("button", { name: "Next", exact: true });
  const onScreen = (step: number) =>
    expect(page.getByText(new RegExp(`Step ${step} of 8`, "i"))).toBeVisible({
      timeout: 20_000,
    });
  const save = async (step: number) => {
    await onStep(step);
    await next.click();
    await onScreen(step + 1);
  };

  // 1 Confirm Your Inquiry: its answers are shown, not asked again, and the
  // ministry can say what has changed.
  await onScreen(1);
  await expect(
    page.getByRole("heading", { name: "What you told us in your inquiry" }),
  ).toBeVisible();
  await expect(
    page.getByText(/reviewers, not AI, make every assessment decision/),
  ).toBeVisible();
  await expect(page.getByText(/in the last five years\?/)).toHaveCount(
    reconfirmRisk ? 3 : 0,
  );
  // Nothing is pre-selected: a step with an unanswered choice is refused, in
  // plain words, rather than passing on the form's own defaults.
  await next.click();
  await expect(page.getByText("Choose Yes or No.").first()).toBeVisible();
  await onScreen(1);
  await answerYesNo(page, "Are your inquiry answers still accurate?", "No");
  await page.getByLabel("What has changed?").fill(INQUIRY_CHANGE);
  if (reconfirmRisk) {
    await answerYesNo(page, /any legal action in the last five years/, "No");
    await answerYesNo(page, /a moral failure among/, "No");
    await answerYesNo(page, /under a financial investigation/, "No");
  }
  await save(1);

  // 2 Leadership Character
  await next.click();
  await expect(page.getByText("Select marital status.").first()).toBeVisible();
  await onScreen(2);
  await page
    .getByLabel(/call to ministry/)
    .fill("E2E fixture narrative: came to faith through a campus ministry.");
  await page
    .getByLabel("Leader Marital Status")
    .selectOption("Married and stable");
  await page
    .getByLabel("Leader Accountability")
    .selectOption("Yes, formal structure");
  await page
    .getByLabel("Decision-Making Model")
    .selectOption("Board approval required");
  await answerYesNo(page, /compensation set by the board/i, "Yes");
  await page.getByLabel(/significant leadership conflict/).fill("None.");
  await chooseRating(page, "Board confrontation willingness", 4);
  await save(2);

  // 3 Doctrinal Depth
  await answerYesNo(page, /affirm your doctrinal statement/i, "Yes");
  await page
    .getByLabel(/gospel presented/)
    .fill("E2E fixture: salvation by grace through faith in Christ alone.");
  await page.getByLabel("Syncretism Practice").selectOption("Never");
  await answerYesNo(page, /position on marriage and sexuality/i, "No");
  await save(3);

  // 4 Governance: a policy is asked for once the ministry says it has one.
  await page.getByLabel("How many board members are independent?").fill("3");
  await page.getByLabel("Board Meeting Frequency").selectOption("Quarterly");
  await expect(page.getByLabel("Your whistleblower policy")).toHaveCount(0);
  await answerYesNo(page, "Conflict of Interest Policy", "Yes");
  await answerYesNo(page, "Whistleblower Policy", "Yes");
  await expect(page.getByLabel("Your whistleblower policy")).toBeVisible();
  await answerYesNo(page, /formal annual review/i, "Yes");
  await answerYesNo(page, /family members of the lead leader/i, "No");
  await page
    .getByLabel(/Board turnover/)
    .fill("E2E fixture: one member rotated off in 2025.");
  await save(4);

  // 5 Financial Stewardship
  await page.getByLabel("Program (%)").fill("80");
  await page.getByLabel("Overhead (%)").fill("20");
  await page.getByLabel("Reserve Fund Level").selectOption("3–6 months");
  await answerYesNo(page, /operated at a deficit/i, "No");
  await answerYesNo(page, /restricted funds tracked separately/i, "Yes");
  await answerYesNo(page, /used for another purpose/i, "No");
  await save(5);

  // 6 Fruit & Strategy: the inquiry's figure is offered, used, then corrected.
  await expect(page.getByLabel("How many")).toHaveValue("");
  await page.getByRole("button", { name: "Use this answer" }).click();
  await expect(page.getByLabel("How many")).toHaveValue("240");
  await page.getByLabel("How many").fill("40");
  await page.getByLabel("Of what").fill("Disciples trained");
  await page
    .getByLabel(/theory of change/)
    .fill("E2E fixture: trained disciples start groups that train others.");
  await page
    .getByLabel(/measure spiritual transformation/)
    .fill("E2E fixture: quarterly check-ins with each group leader.");
  await page
    .getByLabel(/Share one story/)
    .fill("E2E fixture: one volunteer now leads three neighbourhood groups.");
  await tickOption(page, "I have permission to share this story");
  await answerYesNo(page, /independent third party/i, "No");
  await chooseRating(page, "Fruit self score", 4);
  await page.getByRole("button", { name: "Start from this answer" }).click();
  await uploadDocument(page, /Strategic or multi-year plan/, "strategic-plan");
  await save(6);

  // 7 External Relationships: references are fictional .test addresses. ECFA
  // is current, former or never, and only a member is asked about a lapse.
  for (const n of [1, 2, 3]) {
    await page.getByLabel(`Reference ${n} name`).fill(`E2E Reference ${n}`);
    await page.getByLabel(`Reference ${n} role`).fill("Pastor");
    await page
      .getByLabel(`Reference ${n} email`)
      .fill(`e2e-ref-${n}-${runId}@example.test`);
    await page.getByLabel(`Reference ${n} relationship`).fill("Local partner");
  }
  await answerYesNo(page, /significant negative press/i, "No");
  const membership = page.getByLabel(/member of ECFA/);
  const lapse = page.getByText(/membership ever lapsed/);
  await expect(membership).toHaveValue("");
  await membership.selectOption("Former member");
  await expect(lapse).toBeVisible();
  await membership.selectOption("Never a member");
  await expect(lapse).toHaveCount(0);
  await save(7);

  // 8 Documents & Attestation: a document uploads the moment it is chosen.
  await uploadDocument(page, "Current bylaws", "bylaws");
  await tickOption(page, "All information provided is accurate");
  await tickOption(page, "I authorize SAVE to contact the references");
  await page.getByRole("button", { name: "Sign with this name" }).click();
  await expect(page.getByLabel("Signatory Name")).toHaveValue(
    "E2E Lead Leader",
  );
  await page.getByLabel("Signatory Title").fill("Executive Director");
  await onStep(8);
  await page
    .getByRole("button", { name: "Submit Complete Application" })
    .click();
  await expect(
    page
      .getByText(/being processed|have been submitted|has been submitted/i)
      .first(),
  ).toBeVisible({ timeout: 30_000 });
}

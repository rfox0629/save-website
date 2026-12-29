import { expect, type Page } from "@playwright/test";

import { BOARD_ANSWER } from "./fixtures";

export type Kind = "internal" | "external";

/** Answers one invitation the way its respondent does, without an account. */
export async function respond(
  page: Page,
  token: string,
  kind: Kind,
  {
    beforeSubmit = async () => {},
    onBoard = false,
  }: { beforeSubmit?: () => Promise<void>; onBoard?: boolean } = {},
) {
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
    // M-6: asked of everyone inside; only a board member rates the oversight.
    const oversight = page.getByRole("group", {
      name: /empowered to challenge leadership/,
    });
    await expect(oversight).toHaveCount(0);
    await page
      .getByRole("group", { name: /serve on the organization.s board/ })
      .getByRole("radio", { name: onBoard ? "Yes" : "No" })
      .check();
    if (onBoard) {
      await oversight.getByRole("radio", { name: "2" }).check();
      await page.getByLabel("Please explain your rating.").fill(BOARD_ANSWER);
    } else {
      await expect(oversight).toHaveCount(0);
    }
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

  await beforeSubmit();
  await page.getByRole("button", { name: "Share Your Perspective" }).click();
  await expect(
    page.getByText("Thank you for sharing your perspective."),
  ).toBeVisible({ timeout: 20_000 });
}

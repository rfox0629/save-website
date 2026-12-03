import { expect, test, type Page } from "@playwright/test";

import { loadRunState } from "./support/identities";
import { signIn } from "./support/ui";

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
    // The page a reference opens from an invitation on their phone; a used
    // link still renders its "already shared" state.
    const state = loadRunState();
    const { adminClient } = await import("./support/env");
    const { data } = await adminClient()
      .from("voice_alignment_requests")
      .select("invite_token")
      .eq("application_id", state.applicationId!)
      .limit(1)
      .single();
    await page.goto(`/voice-alignment/${data!.invite_token}`);
    await expectNoSidewaysScroll(page);
    await capture(page, "mobile-voice-alignment");
  });

  test("staff workspace", async ({ page }) => {
    const state = loadRunState();
    await signIn(page, state.reviewer, `/applications/${state.applicationId}`);
    await expect(page.locator("#decision")).toBeAttached();
    await expectNoSidewaysScroll(page);
    await capture(page, "mobile-staff-workspace");
  });
});

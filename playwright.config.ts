import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests for the full SAVE workflow.
 *
 * They run against a disposable local Supabase stack (`supabase start`) and a
 * production build of this app on localhost — never against savestandard.org
 * or the production database. `e2e/global-setup.ts` refuses to run when
 * NEXT_PUBLIC_SUPABASE_URL is not a local address.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;
/** The same build, with two-step sign-in optional: 12-optional-two-step. */
const OPTIONAL_PORT = PORT + 1;
const MOCK_OPENAI_PORT = Number(process.env.MOCK_OPENAI_PORT ?? 3199);

export default defineConfig({
  testDir: "./e2e",
  // The workflow is one ministry's journey through ordered stages, so the
  // specs share state and must run in order, on one worker.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
    ["json", { outputFile: "test-results/e2e-results.json" }],
  ],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: /mobile\.spec\.ts/,
    },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"] },
      testMatch: /mobile\.spec\.ts/,
      dependencies: ["desktop"],
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        {
          // OpenAI stand-in: deterministic, offline, labelled fixture replies.
          command: "node e2e/support/mock-openai.mjs",
          url: `http://127.0.0.1:${MOCK_OPENAI_PORT}/health`,
          env: { MOCK_OPENAI_PORT: String(MOCK_OPENAI_PORT) },
          reuseExistingServer: false,
          timeout: 15_000,
        },
        {
          command: `npx next start -p ${PORT}`,
          url: `${baseURL}/login`,
          env: {
            OPENAI_API_KEY: "e2e-fixture-key",
            OPENAI_BASE_URL: `http://127.0.0.1:${MOCK_OPENAI_PORT}/v1`,
            STAFF_TWO_STEP_SIGN_IN: "required",
          },
          reuseExistingServer: false,
          timeout: 120_000,
          stdout: "pipe",
          stderr: "pipe",
        },
        {
          command: `npx next start -p ${OPTIONAL_PORT}`,
          url: `http://127.0.0.1:${OPTIONAL_PORT}/login`,
          env: { STAFF_TWO_STEP_SIGN_IN: "" },
          reuseExistingServer: false,
          timeout: 120_000,
        },
      ],
});

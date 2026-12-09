/**
 * Playwright settings for the one end-to-end smoke test (e2e/smoke.e2e.ts).
 * Start the app first (pnpm.cmd dev), then run: pnpm.cmd e2e
 * First time only, download the test browser: pnpm.cmd exec playwright install chromium
 */
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts", // not *.test.ts, so vitest never picks it up
  timeout: 120_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100",
    headless: true,
    screenshot: "only-on-failure",
  },
});

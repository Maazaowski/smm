import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PLAYWRIGHT_PORT ?? 3100);

/**
 * Local `next dev` by default. Set PW_BASE_URL to run the same specs against a
 * deployed site instead, e.g. PW_BASE_URL=https://www.maazaowski.com; no dev
 * server is started in that case.
 */
const remoteURL = process.env.PW_BASE_URL;
const baseURL = remoteURL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  /**
   * Two workers, not the CPU count: every page here hits Neon over the network,
   * and five parallel workers push a cold serverless Postgres into 30s+
   * responses that look like navigation timeouts.
   */
  workers: 2,
  reporter: process.env.CI ? "github" : "list",

  /**
   * Generous timeouts on purpose: this suite runs against `next dev`, and a
   * cold Turbopack compile of a route can take 10s+ on first hit. The default
   * 5s expect timeout turns that into a flaky failure that looks like a bug.
   */
  timeout: 60_000,
  expect: { timeout: 15_000 },

  use: {
    baseURL,
    trace: "on-first-retry",
    navigationTimeout: 30_000,
  },

  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    /**
     * Phone width for the essay page only: the admin and project specs are
     * desktop flows, and doubling them would double the Neon load for nothing.
     */
    {
      name: "mobile",
      testMatch: /blog-post.spec.ts/,
      use: { ...devices["Pixel 7"] },
    },
  ],

  webServer: remoteURL
    ? undefined
    : {
        command: `npm run dev -- -p ${PORT}`,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});

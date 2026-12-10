import { defineConfig, devices } from "@playwright/test";

const desktopBaseUrl = process.env.E2E_DESKTOP_BASE_URL ?? "http://127.0.0.1:1420";
const shareBaseUrl = process.env.E2E_SHARE_BASE_URL ?? "http://127.0.0.1:1421";

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results",
  // Keep every visual baseline under tests/visual, even though the visual
  // project lives in its own directory.
  snapshotPathTemplate:
    "tests/visual/__screenshots__/{projectName}/{arg}-{platform}{ext}",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  // Do not hide flakiness behind retries. A failure is a failure.
  retries: 0,
  workers: 1,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      animations: "disabled",
      maxDiffPixelRatio: 0.01,
    },
  },
  reporter: process.env.CI
    ? [["github"], ["list"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: desktopBaseUrl,
    colorScheme: "light",
    deviceScaleFactor: 1,
    locale: "en-US",
    reducedMotion: "reduce",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: "chromium",
      testDir: "tests/e2e",
      use: {
        ...devices["Desktop Chrome"],
        deviceScaleFactor: 1,
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "visual",
      testDir: "tests/visual",
      use: {
        ...devices["Desktop Chrome"],
        deviceScaleFactor: 1,
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: [
    {
      command: "pnpm dev --port 1420 --host 127.0.0.1 --strictPort",
      url: desktopBaseUrl,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "pnpm --dir share dev --port 1421 --host 127.0.0.1 --strictPort",
      url: shareBaseUrl,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});

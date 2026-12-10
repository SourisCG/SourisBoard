import { test as base, expect } from "@playwright/test";

interface ErrorGuardFixtures {
  pageErrors: string[];
}

/**
 * Fails the test when the browser reports an uncaught exception. Console
 * errors are intentionally not treated as failures because expected network
 * failures (for example, no signaling server) are logged as console errors by
 * the browser.
 */
export const test = base.extend<ErrorGuardFixtures>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => {
        errors.push(error.message);
      });

      await use(errors);

      expect(
        errors,
        `Uncaught page errors:\n${errors.map((message) => `- ${message}`).join("\n")}`,
      ).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

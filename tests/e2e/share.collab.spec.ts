import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { setSharePreferences, shareBaseUrl } from "./support/preferences";

const liveCollaboration = process.env.E2E_LIVE_COLLAB === "1";

test.describe("share page live collaboration", () => {
  // The regular E2E suite runs without a signaling server. Enable this spec
  // with `E2E_LIVE_COLLAB=1` after starting a local signaling worker on
  // http://127.0.0.1:8787 (the share dev server proxies /signal there).
  test.skip(
    !liveCollaboration,
    "Set E2E_LIVE_COLLAB=1 with a signaling server on 127.0.0.1:8787",
  );

  test("two browsers join, see each other, and exchange elements", async ({
    browser,
  }) => {
    const roomId = crypto.randomUUID().replace(/-/g, "");
    const roomKey = crypto.randomUUID();
    const url = `${shareBaseUrl}/r/${roomId}#${roomKey}`;

    const aliceContext = await browser.newContext({
      viewport: { width: 1200, height: 800 },
    });
    const bobContext = await browser.newContext({
      viewport: { width: 1200, height: 800 },
    });

    const join = async (context: typeof aliceContext, name: string): Promise<Page> => {
      const page = await context.newPage();
      await setSharePreferences(page, { language: "en", theme: "light" });
      await page.goto(url);
      await page.getByLabel("Your name").fill(name);
      await page.getByRole("button", { name: "Join the whiteboard" }).click();
      await expect(page.locator(".workspace")).toBeVisible();
      return page;
    };

    try {
      const alice = await join(aliceContext, "Alice");
      const bob = await join(bobContext, "Bob");

      await expect(alice.locator(".status-pill")).toHaveText("Synced", {
        timeout: 25_000,
      });
      await expect(bob.locator(".status-pill")).toHaveText("Synced", {
        timeout: 25_000,
      });
      await expect(alice.locator(".participants-count")).toHaveText("2");
      await expect(bob.locator(".participants-count")).toHaveText("2");

      const before = await bob.locator("canvas.interactive").screenshot();
      await alice.locator("canvas.interactive").click({
        position: { x: 400, y: 300 },
      });
      await alice.keyboard.press("r");
      await alice.mouse.move(400, 300);
      await alice.mouse.down();
      await alice.mouse.move(650, 460, { steps: 15 });
      await alice.mouse.up();

      await expect
        .poll(
          async () =>
            (await bob.locator("canvas.interactive").screenshot()).equals(before),
          { timeout: 15_000, message: "Bob should receive Alice's rectangle" },
        )
        .toBe(false);
    } finally {
      await aliceContext.close();
      await bobContext.close();
    }
  });
});

import { expect, test } from "./support/fixtures";
import {
  ROOM_ID,
  ROOM_KEY,
  setSharePreferences,
  shareUrl,
} from "./support/preferences";

test.describe("share page smoke", () => {
  test("renders invalid link states without opening a session", async ({ page }) => {
    await setSharePreferences(page, { language: "en", theme: "light" });

    await page.goto(shareUrl(`/r/${ROOM_ID}`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "The room key is missing",
    );

    await page.goto(shareUrl(`/r/${ROOM_ID}?key=${ROOM_KEY}`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "The room key is in the wrong place",
    );

    await page.goto(shareUrl("/r/too-short"));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "This link is not valid",
    );
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("validates the join form and shows the no-signal state", async ({ page }) => {
    await setSharePreferences(page, { language: "en", theme: "light" });
    await page.goto(shareUrl());

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Draw together, no accounts needed",
      }),
    ).toBeVisible();

    const join = page.getByRole("button", { name: "Join the whiteboard" });
    const name = page.getByLabel("Your name");

    await expect(join).toBeDisabled();
    await name.fill("   ");
    await expect(join).toBeDisabled();
    await name.fill("QA Tester");
    await expect(join).toBeEnabled();

    await join.click();
    await expect(page.locator(".workspace")).toBeVisible();
    await expect(page.locator(".status-pill")).toBeVisible();

    // There is no signaling server in E2E. Dispatch the same browser event a
    // network loss produces instead of waiting for the signaling timeout or
    // depending on real WebRTC peers.
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
    });

    await expect(page.locator(".status-pill")).toHaveText("No signal");
    await expect(page.getByRole("alert")).toContainText(
      "Could not connect to the signaling service",
    );
    await expect(page.getByRole("button", { name: "Retry connection" })).toBeVisible();
  });
});

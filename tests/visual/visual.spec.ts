import { expect, test } from "../e2e/support/fixtures";
import type { Language, Theme } from "../e2e/support/preferences";
import {
  ROOM_ID,
  setDesktopPreferences,
  setSharePreferences,
  shareUrl,
  waitForFonts,
} from "../e2e/support/preferences";

const themes: Theme[] = ["light", "dark"];
const languages: Language[] = ["en", "es"];

for (const theme of themes) {
  for (const language of languages) {
    test(`onboarding ${theme} ${language}`, async ({ page }) => {
      await setDesktopPreferences(page, { language, theme });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await waitForFonts(page);

      await expect(page).toHaveScreenshot(`onboarding-${theme}-${language}.png`, {
        fullPage: true,
      });
    });

    test(`UI Lab ${theme} ${language}`, async ({ page }) => {
      await setDesktopPreferences(page, { language, theme });
      await page.goto("/?lab=1");
      await expect(
        page.getByRole("heading", { level: 1, name: /UI Lab/i }),
      ).toBeVisible();
      await waitForFonts(page);

      await expect(page).toHaveScreenshot(`ui-lab-${theme}-${language}.png`, {
        fullPage: true,
      });
    });
  }
}

test("share join page light en", async ({ page }) => {
  await setSharePreferences(page, { language: "en", theme: "light" });
  await page.goto(shareUrl());
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await waitForFonts(page);

  await expect(page).toHaveScreenshot("share-join-light-en.png", {
    fullPage: true,
  });
});

test("share invalid page dark es", async ({ page }) => {
  await setSharePreferences(page, { language: "es", theme: "dark" });
  await page.goto(shareUrl(`/r/${ROOM_ID}`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await waitForFonts(page);

  await expect(page).toHaveScreenshot("share-invalid-dark-es.png", {
    fullPage: true,
  });
});

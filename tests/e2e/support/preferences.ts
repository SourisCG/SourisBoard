import type { Page } from "@playwright/test";

export type Language = "en" | "es";
export type Theme = "light" | "dark";

export const ROOM_ID = "A1b2C3d4E5f6G7h8";
export const ROOM_KEY = "e2e-test-room-key";

export const shareBaseUrl = process.env.E2E_SHARE_BASE_URL ?? "http://127.0.0.1:1421";

export function shareUrl(path = `/r/${ROOM_ID}#${ROOM_KEY}`): string {
  return new URL(path, shareBaseUrl).toString();
}

export async function setDesktopPreferences(
  page: Page,
  preferences: { language: Language; theme: Theme },
): Promise<void> {
  await page.addInitScript((values) => {
    localStorage.setItem("sourisboard.language", values.language);
    localStorage.setItem("sourisboard.theme", values.theme);
  }, preferences);
}

export async function setSharePreferences(
  page: Page,
  preferences: { language: Language; theme: Theme },
): Promise<void> {
  await page.addInitScript((values) => {
    localStorage.setItem("sourisboard.share.language", values.language);
    localStorage.setItem("sourisboard.share.theme", values.theme);
  }, preferences);
}

export async function waitForFonts(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

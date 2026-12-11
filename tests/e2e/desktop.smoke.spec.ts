import { expect, test } from "./support/fixtures";
import {
  setDesktopPreferences,
  setSharePreferences,
  shareUrl,
} from "./support/preferences";

test.describe("desktop web smoke", () => {
  test("onboarding renders and desktop-only actions are disabled", async ({ page }) => {
    await setDesktopPreferences(page, { language: "en", theme: "light" });
    await page.goto("/");

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Think, write, and draw without leaving home",
      }),
    ).toBeVisible();
    await expect(page.getByRole("status")).toHaveText(
      "This feature is only available in the desktop app.",
    );

    await expect(
      page.getByRole("button", { name: "Create default vault" }),
    ).toBeDisabled();
    await expect(page.getByRole("button", { name: "Open vault" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Create vault" })).toBeDisabled();

    await expect(
      page.getByRole("heading", { level: 2, name: "Recent vaults" }),
    ).toBeVisible();
    await expect(page.getByText("No recent vaults yet.")).toBeVisible();
  });

  test("UI Lab renders buttons, inputs, and the example dialog", async ({ page }) => {
    await setDesktopPreferences(page, { language: "en", theme: "light" });
    await page.goto("/?lab=1");

    await expect(page.getByRole("heading", { level: 1, name: "UI Lab" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Primary" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Secondary" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Name" })).toBeVisible();
    await expect(page.getByText("--bg-app")).toBeVisible();

    await page.getByRole("button", { name: "Open dialog" }).click();

    const dialog = page.getByRole("dialog", { name: "Create note" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Title" })).toBeVisible();

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  });

  test("settings dialog changes theme and language and persists both", async ({
    page,
  }) => {
    // Start from the browser defaults (en-US + light system theme), then let
    // the dialog persist its own choices across navigations.
    await page.goto("/tests/e2e/harness/settings.html");

    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();

    await page.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("sourisboard.theme")))
      .toBe("dark");

    await page.getByRole("button", { name: /Español/ }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByRole("dialog", { name: "Ajustes" })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("sourisboard.language")))
      .toBe("es");

    await page.goto("/");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Piensa, escribe y dibuja sin salir de casa",
      }),
    ).toBeVisible();
    await expect(page.getByRole("status")).toHaveText(
      "Esta función solo está disponible en la app de escritorio.",
    );
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await page.goto("/tests/e2e/harness/settings.html");
    await expect(page.getByRole("dialog", { name: "Ajustes" })).toBeVisible();
    await page.getByRole("button", { name: /English/ }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("responsive desktop viewports avoid horizontal overflow", async ({ page }) => {
    await setDesktopPreferences(page, { language: "en", theme: "light" });

    const viewports = [
      { label: "1440x900", width: 1440, height: 900 },
      { label: "960x720", width: 960, height: 720 },
      { label: "640x800", width: 640, height: 800 },
    ];

    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto("/");
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "Think, write, and draw without leaving home",
        }),
      ).toBeVisible();

      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));

      expect(
        metrics.scrollWidth,
        `horizontal overflow at ${viewport.label}: ${metrics.scrollWidth}px > ${metrics.innerWidth}px`,
      ).toBeLessThanOrEqual(metrics.innerWidth);
    }
  });

  test("titlebar and share brand render typographic wordmarks without logo SVGs", async ({
    page,
  }) => {
    await setDesktopPreferences(page, { language: "en", theme: "light" });
    await page.goto("/");

    const dragRegion = page.locator("[data-tauri-drag-region]");
    await expect(dragRegion).toContainText("SourisBoard");
    await expect(dragRegion.locator("svg")).toHaveCount(0);

    await setSharePreferences(page, { language: "en", theme: "light" });
    await page.goto(shareUrl());

    const brand = page.locator(".brand").first();
    await expect(brand).toContainText("SourisBoard");
    await expect(page.locator(".brand svg")).toHaveCount(0);
  });
});

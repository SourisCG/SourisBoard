import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import {
  ROOM_ID,
  setDesktopPreferences,
  setSharePreferences,
  shareUrl,
} from "./support/preferences";

type AxeViolation = Awaited<ReturnType<AxeBuilder["analyze"]>>["violations"][number];

function seriousOrCritical(violations: AxeViolation[]): AxeViolation[] {
  return violations.filter(
    (violation) => violation.impact === "serious" || violation.impact === "critical",
  );
}

function formatViolations(violations: AxeViolation[]): string {
  return violations
    .map((violation) => {
      const nodes = violation.nodes
        .map((node) => `  - ${node.target.join(" ")}`)
        .join("\n");
      return `${violation.id} (${violation.impact}): ${violation.help}\n${nodes}`;
    })
    .join("\n\n");
}

async function expectNoSeriousA11yViolations(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const violations = seriousOrCritical(results.violations);

  expect(
    violations.length,
    `${label} has serious or critical axe violations:\n${formatViolations(violations)}`,
  ).toBe(0);
}

const themes = ["light", "dark"] as const;

for (const theme of themes) {
  test.describe(`accessibility ${theme} @a11y`, () => {
    test(`desktop onboarding has no serious or critical axe violations (${theme})`, async ({
      page,
    }) => {
      await setDesktopPreferences(page, { language: "en", theme });
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "Think, write, and draw without leaving home",
        }),
      ).toBeVisible();

      await expectNoSeriousA11yViolations(page, `desktop onboarding (${theme})`);
    });

    test(`UI Lab has no serious or critical axe violations (${theme})`, async ({
      page,
    }) => {
      await setDesktopPreferences(page, { language: "en", theme });
      await page.goto("/?lab=1");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(
        page.getByRole("heading", { level: 1, name: "UI Lab" }),
      ).toBeVisible();

      await expectNoSeriousA11yViolations(page, `UI Lab (${theme})`);
    });

    test(`share invalid link page has no serious or critical axe violations (${theme})`, async ({
      page,
    }) => {
      await setSharePreferences(page, { language: "en", theme });
      await page.goto(shareUrl(`/r/${ROOM_ID}`));
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "The room key is missing",
      );

      await expectNoSeriousA11yViolations(
        page,
        `share invalid link page (${theme})`,
      );
    });

    test(`share join page has no serious or critical axe violations (${theme})`, async ({
      page,
    }) => {
      await setSharePreferences(page, { language: "en", theme });
      await page.goto(shareUrl());
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "Draw together, no accounts needed",
        }),
      ).toBeVisible();

      await expectNoSeriousA11yViolations(page, `share join page (${theme})`);
    });

    test(`titlebar and share brand omit logo SVGs (${theme})`, async ({ page }) => {
      await setDesktopPreferences(page, { language: "en", theme });
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      const dragRegion = page.locator("[data-tauri-drag-region]");
      await expect(dragRegion).toContainText("SourisBoard");
      await expect(dragRegion.locator("svg")).toHaveCount(0);

      await setSharePreferences(page, { language: "en", theme });
      await page.goto(shareUrl());

      const brand = page.locator(".brand").first();
      await expect(brand).toContainText("SourisBoard");
      await expect(page.locator(".brand svg")).toHaveCount(0);
    });
  });
}

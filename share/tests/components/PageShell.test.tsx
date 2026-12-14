import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { translate } from "../../src/i18n";
import { PageShell } from "../../src/components/PageShell";

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
  translate("en", key, vars);

function renderShell(): HTMLElement {
  const { container } = render(
    <PageShell
      language="en"
      theme="light"
      t={t}
      onChangeLanguage={() => {}}
      onToggleTheme={() => {}}
    >
      <h1>Shared whiteboard</h1>
    </PageShell>,
  );
  return container;
}

describe("PageShell", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders its content and typographic brand without a logo icon", () => {
    const container = renderShell();

    expect(
      screen.getByRole("heading", { level: 1, name: "Shared whiteboard" }),
    ).toBeVisible();

    const brand = container.querySelector(".brand");
    expect(brand).not.toBeNull();
    expect(brand?.textContent).toContain("SourisBoard");
    expect(brand?.querySelector("svg, img, picture")).toBeNull();
    expect(brand?.querySelector(".icon, [class*='logo']")).toBeNull();
  });

  it("does not render the generic lobby glow blur layer", () => {
    const container = renderShell();

    expect(container.querySelector(".lobby-glow")).toBeNull();
  });
});

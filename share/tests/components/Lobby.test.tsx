import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { translate } from "../../src/i18n";
import { Lobby } from "../../src/components/Lobby";

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
  translate("en", key, vars);

function renderLobby(): HTMLElement {
  const { container } = render(
    <Lobby
      roomId="A1b2C3d4E5f6G7h8"
      initialName=""
      language="en"
      theme="light"
      t={t}
      onJoin={() => {}}
      onChangeLanguage={() => {}}
      onToggleTheme={() => {}}
    />,
  );
  return container;
}

describe("Lobby", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the join form and typographic brand without a logo icon", () => {
    const container = renderLobby();

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Draw together, no accounts needed",
      }),
    ).toBeVisible();
    expect(screen.getByLabelText("Your name")).toBeVisible();

    const brand = container.querySelector(".brand");
    expect(brand).not.toBeNull();
    expect(brand?.textContent).toContain("SourisBoard");
    expect(brand?.querySelector("svg, img, picture")).toBeNull();
    expect(brand?.querySelector(".icon, [class*='logo']")).toBeNull();
  });

  it("does not render the generic lobby glow blur layer", () => {
    const container = renderLobby();

    expect(container.querySelector(".lobby-glow")).toBeNull();
  });
});

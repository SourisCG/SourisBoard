import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { TooltipProvider } from "@/shared/ui/Tooltip";
import { UiLab } from "@/features/onboarding/UiLab";

function renderUiLab() {
  render(
    <TooltipProvider>
      <UiLab />
    </TooltipProvider>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

describe("UiLab", () => {
  it("renders the component showcase and theme tokens", () => {
    renderUiLab();

    expect(
      screen.getByRole("heading", { level: 1, name: "UI Lab" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: i18n.t("uiLab.nameLabel") }),
    ).toBeInTheDocument();
    expect(screen.getByText("--bg-app")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: i18n.t("uiLab.copyLink") }),
    ).toHaveAttribute("aria-label", i18n.t("uiLab.copyLink"));
  });

  it("renders the showcase with translated Spanish labels", async () => {
    await i18n.changeLanguage("es");
    renderUiLab();

    expect(
      screen.getByRole("heading", { level: 2, name: "Botones" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Primario" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nombre" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abrir diálogo" })).toBeInTheDocument();
  });

  it("opens and closes the example dialog", async () => {
    const user = userEvent.setup();
    renderUiLab();

    await user.click(screen.getByRole("button", { name: i18n.t("uiLab.openDialog") }));

    const dialog = await screen.findByRole("dialog", {
      name: i18n.t("uiLab.dialogTitle"),
    });
    expect(dialog).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: i18n.t("uiLab.titleLabel") }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: i18n.t("common.close") }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});

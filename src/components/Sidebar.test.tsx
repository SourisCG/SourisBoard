import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultSummary } from "@/lib/tauri";
import i18n from "@/i18n";
import { TooltipProvider } from "./Tooltip";
import { Sidebar } from "./Sidebar";

const vault: VaultSummary = {
  id: "vault-1",
  name: "Personal",
  path: "/home/souris/Vaults/Personal",
  lastOpenedAt: "2026-01-15T10:00:00.000Z",
};

function renderSidebar(
  overrides: Partial<{
    onOpenSettings: () => void;
    onNewNote: () => void;
  }> = {},
) {
  const onOpenSettings = overrides.onOpenSettings ?? vi.fn();
  const onNewNote = overrides.onNewNote ?? vi.fn();

  render(
    <TooltipProvider>
      <Sidebar vault={vault} onOpenSettings={onOpenSettings} onNewNote={onNewNote} />
    </TooltipProvider>,
  );

  return { onOpenSettings, onNewNote };
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

describe("Sidebar", () => {
  it("renders the vault and all navigation labels", () => {
    renderSidebar();

    expect(screen.getAllByText("Personal")).toHaveLength(2);
    expect(screen.getByText(vault.path)).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "SourisBoard" })).toBeInTheDocument();

    for (const label of ["Notes", "Drawings", "Canvases", "Favorites", "Tags"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }

    expect(screen.getByRole("button", { name: "Notes" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("moves aria-current when another section is selected", async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.click(screen.getByRole("button", { name: "Drawings" }));

    expect(screen.getByRole("button", { name: "Drawings" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("button", { name: "Notes" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("calls onOpenSettings from the settings icon button", async () => {
    const user = userEvent.setup();
    const { onOpenSettings } = renderSidebar();

    const settingsButton = screen.getByRole("button", { name: "Settings" });
    expect(settingsButton).toHaveAttribute("aria-label", "Settings");

    await user.click(settingsButton);

    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("calls onNewNote from the new note action", async () => {
    const user = userEvent.setup();
    const { onNewNote } = renderSidebar();

    await user.click(screen.getByRole("button", { name: "New note" }));

    expect(onNewNote).toHaveBeenCalledTimes(1);
  });

  it("keeps accessible names for collapsed navigation and actions", async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    for (const label of ["Notes", "Drawings", "Canvases", "Favorites", "Tags"]) {
      const button = screen.getByRole("button", { name: label });
      expect(button).toHaveAttribute("title", label);
    }

    for (const label of ["New note", "Search", "Settings"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }

    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });

  it("collapses and expands while updating the accessible toggle label", async () => {
    const user = userEvent.setup();
    renderSidebar();

    const collapseButton = screen.getByRole("button", {
      name: "Collapse sidebar",
    });
    expect(screen.getByText("Notes")).toBeInTheDocument();

    await user.click(collapseButton);

    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Collapse sidebar" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Notes")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(
      screen.getByRole("button", { name: "Collapse sidebar" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Notes")).toBeInTheDocument();
  });
});

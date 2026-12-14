import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DriveStatus } from "@/features/drive/api/drive";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import { TooltipProvider } from "@/shared/ui/Tooltip";
import { Sidebar } from "@/shared/layout/Sidebar";
import styles from "@/shared/layout/Sidebar.module.css";

const vault: VaultSummary = {
  id: "vault-1",
  name: "Personal",
  path: "/home/souris/Vaults/Personal",
  lastOpenedAt: "2026-01-15T10:00:00.000Z",
};

type SidebarTestProps = ComponentProps<typeof Sidebar> & {
  hidden?: boolean;
  driveStatus?: DriveStatus | null;
  onHiddenChange?: (hidden: boolean) => void;
};

const SidebarUnderTest = Sidebar as unknown as (
  props: SidebarTestProps,
) => JSX.Element;

interface SidebarOverrides {
  onOpenSettings?: () => void;
  onNewNote?: () => void;
  onHiddenChange?: (hidden: boolean) => void;
  driveStatus?: DriveStatus | null;
  hidden?: boolean;
}

function sidebarElement(overrides: SidebarOverrides = {}) {
  return (
    <TooltipProvider>
      <SidebarUnderTest
        vault={vault}
        onOpenSettings={overrides.onOpenSettings ?? vi.fn()}
        onNewNote={overrides.onNewNote ?? vi.fn()}
        onHiddenChange={overrides.onHiddenChange}
        driveStatus={overrides.driveStatus}
        hidden={overrides.hidden}
      />
    </TooltipProvider>
  );
}

function renderSidebar(overrides: SidebarOverrides = {}) {
  const onOpenSettings = overrides.onOpenSettings ?? vi.fn();
  const onNewNote = overrides.onNewNote ?? vi.fn();
  const onHiddenChange = overrides.onHiddenChange ?? vi.fn();
  const view = render(
    sidebarElement({ ...overrides, onOpenSettings, onNewNote, onHiddenChange }),
  );

  return { ...view, onOpenSettings, onNewNote, onHiddenChange };
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

describe("Sidebar", () => {
  it("renders the vault switcher avatar and all icon navigation buttons in the activity bar", () => {
    renderSidebar();

    expect(
      screen.getByRole("button", { name: "Switch vault: Personal" }),
    ).toBeInTheDocument();
    expect(screen.getByText("P")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "SourisBoard" })).toBeInTheDocument();

    for (const label of ["Notes", "Drawings", "Canvases", "Favorites", "Tags"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }

    expect(screen.getByRole("button", { name: "Notes" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("does not render the duplicate bottom vault chip", () => {
    renderSidebar();

    expect(screen.queryByText("Personal")).not.toBeInTheDocument();
    expect(screen.queryByTitle(vault.name)).not.toBeInTheDocument();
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

  it("omits the sync indicator when Drive status is not provided", () => {
    renderSidebar();

    expect(
      screen.queryByRole("status", { name: "Everything synced" }),
    ).not.toBeInTheDocument();
    expect(document.querySelector(`.${styles.syncDot}`)).toBeNull();
  });

  it("omits the fake green sync dot when Drive is disconnected", () => {
    renderSidebar({ driveStatus: { connected: false, syncing: false } });

    expect(
      screen.queryByRole("status", { name: "Everything synced" }),
    ).not.toBeInTheDocument();
    expect(document.querySelector(`.${styles.syncDot}`)).toBeNull();
  });

  it("shows the Drive sync indicator only when Drive is connected", () => {
    renderSidebar({ driveStatus: { connected: true, syncing: false } });

    expect(
      screen.getByRole("status", { name: "Everything synced" }),
    ).toBeInTheDocument();
    expect(document.querySelector(`.${styles.syncDot}`)).not.toBeNull();
  });

  it("hides completely and reports the hidden state when collapsed", async () => {
    const user = userEvent.setup();
    const { onHiddenChange } = renderSidebar();

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(onHiddenChange).toHaveBeenCalledWith(true);
    expect(
      screen.queryByRole("navigation", { name: "SourisBoard" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Notes" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Collapse sidebar" }),
    ).not.toBeInTheDocument();
  });

  it("renders nothing while hidden and returns when shown again", () => {
    const onHiddenChange = vi.fn();
    const onOpenSettings = vi.fn();
    const onNewNote = vi.fn();

    const { rerender } = render(
      sidebarElement({ hidden: true, onHiddenChange, onOpenSettings, onNewNote }),
    );

    expect(
      screen.queryByRole("navigation", { name: "SourisBoard" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Collapse sidebar" }),
    ).not.toBeInTheDocument();

    rerender(
      sidebarElement({ hidden: false, onHiddenChange, onOpenSettings, onNewNote }),
    );

    expect(screen.getByRole("navigation", { name: "SourisBoard" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Collapse sidebar" }),
    ).toBeInTheDocument();
  });

  it("caps quick-switch vaults in the dropdown and exposes the full Vaults menu item", async () => {
    const user = userEvent.setup();
    const onOpenVaults = vi.fn();
    const manyVaults: VaultSummary[] = Array.from({ length: 8 }, (_, idx) => ({
      id: `vault-${idx + 1}`,
      name: `Vault ${idx + 1}`,
      path: `/home/souris/Vaults/V${idx + 1}`,
      lastOpenedAt: `2026-01-${String(20 - idx).padStart(2, "0")}T10:00:00.000Z`,
    }));

    render(
      <TooltipProvider>
        <SidebarUnderTest
          vault={manyVaults[0]!}
          vaults={manyVaults}
          onOpenSettings={vi.fn()}
          onOpenVaults={onOpenVaults}
        />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Switch vault: Vault 1" }));
    expect(await screen.findByText("Vaults · 8")).toBeInTheDocument();
    const allVaultsItem = await screen.findByRole("menuitem", {
      name: "All vaults (8)…",
    });
    await user.click(allVaultsItem);
    expect(onOpenVaults).toHaveBeenCalledTimes(1);
  });
});

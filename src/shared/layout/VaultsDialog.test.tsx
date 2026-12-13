import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as TauriModule from "@/shared/lib/tauri";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import { VaultsDialog } from "@/shared/layout/VaultsDialog";

const tauriState = vi.hoisted(() => ({ isTauri: true }));

vi.mock("@/shared/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof TauriModule>();
  return {
    ...actual,
    get isTauri() {
      return tauriState.isTauri;
    },
  };
});

const manyVaults: VaultSummary[] = [
  { id: "1", name: "Zebra", path: "/vaults/zebra", lastOpenedAt: "2026-01-10T10:00:00.000Z" },
  { id: "2", name: "Alpha", path: "/vaults/alpha", lastOpenedAt: "2026-01-12T10:00:00.000Z" },
  { id: "3", name: "Personal", path: "/vaults/personal", lastOpenedAt: "2026-01-20T10:00:00.000Z" },
  { id: "4", name: "Work", path: "/vaults/work-notes", lastOpenedAt: "2026-01-19T10:00:00.000Z" },
  { id: "5", name: "Gamma", path: "/vaults/gamma", lastOpenedAt: "2026-01-18T10:00:00.000Z" },
  { id: "6", name: "Delta", path: "/vaults/delta", lastOpenedAt: "2026-01-17T10:00:00.000Z" },
  { id: "7", name: "Epsilon", path: "/vaults/epsilon", lastOpenedAt: "2026-01-16T10:00:00.000Z" },
  { id: "8", name: "Omega", path: "/vaults/omega", lastOpenedAt: "2026-01-15T10:00:00.000Z" },
];

beforeEach(async () => {
  tauriState.isTauri = true;
  await i18n.changeLanguage("en");
});

describe("VaultsDialog", () => {
  it("lists many vaults, sorts recent vs A-Z, and filters by name or path", async () => {
    const user = userEvent.setup();
    const onOpenVault = vi.fn();
    const onOpenChange = vi.fn();
    const onRemoveVault = vi.fn();

    render(
      <VaultsDialog
        open
        onOpenChange={onOpenChange}
        vaults={manyVaults}
        activeVaultId="3"
        defaultPath="/vaults/SourisBoard"
        onOpenVault={onOpenVault}
        onRemoveVault={onRemoveVault}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Vaults" });
    expect(within(dialog).getByText("8 vaults")).toBeInTheDocument();
    expect(within(dialog).getByText("Active")).toBeInTheDocument();

    const list = within(dialog).getByRole("list", { name: "Vaults" });
    const initialButtons = within(list)
      .getAllByRole("button")
      .filter((btn) => !btn.getAttribute("aria-label")?.startsWith("Remove "));
    expect(initialButtons[0]).toHaveTextContent("Personal");
    expect(initialButtons[1]).toHaveTextContent("Work");

    await user.click(within(dialog).getByRole("button", { name: "A-Z" }));
    const alphaButtons = within(list)
      .getAllByRole("button")
      .filter((btn) => !btn.getAttribute("aria-label")?.startsWith("Remove "));
    expect(alphaButtons[0]).toHaveTextContent("Alpha");
    expect(alphaButtons[alphaButtons.length - 1]).toHaveTextContent("Zebra");

    const search = within(dialog).getByRole("searchbox", { name: "Search vaults" });
    await user.type(search, "work-notes");
    expect(within(dialog).getByText("1 of 8 vaults")).toBeInTheDocument();
    expect(within(list).getByText("Work")).toBeInTheDocument();
    expect(within(list).queryByText("Alpha")).not.toBeInTheDocument();

    await user.click(within(list).getByRole("button", { name: /^Work/ }));
    expect(onOpenVault).toHaveBeenCalledWith(manyVaults[3]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows empty search state and triggers remove callback", async () => {
    const user = userEvent.setup();
    const onRemoveVault = vi.fn();

    render(
      <VaultsDialog
        open
        onOpenChange={vi.fn()}
        vaults={manyVaults}
        onOpenVault={vi.fn()}
        onRemoveVault={onRemoveVault}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Vaults" });
    await user.click(
      within(dialog).getByRole("button", { name: "Remove “Zebra” from registry" }),
    );
    expect(onRemoveVault).toHaveBeenCalledWith(manyVaults[0]);

    const search = within(dialog).getByRole("searchbox", { name: "Search vaults" });
    await user.type(search, "nonexistent");
    expect(
      within(dialog).getByText("No vaults match “nonexistent”."),
    ).toBeInTheDocument();
  });
});

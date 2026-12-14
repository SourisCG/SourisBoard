import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as TauriModule from "@/shared/lib/tauri";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import { TooltipProvider } from "@/shared/ui/Tooltip";
import { App } from "@/app/App";

const tauriMock = vi.hoisted(() => ({
  isTauri: true,
  pickFolder: vi.fn<(defaultPath?: string) => Promise<string | null>>(),
  listVaults: vi.fn<() => Promise<VaultSummary[]>>(),
  getDefaultVaultPath: vi.fn<() => Promise<string>>(),
  createVault: vi.fn<(path: string, name: string) => Promise<VaultSummary>>(),
  openVault: vi.fn<(path: string) => Promise<VaultSummary>>(),
}));

vi.mock("@/shared/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof TauriModule>();

  return {
    ...actual,
    get isTauri() {
      return tauriMock.isTauri;
    },
    pickFolder: tauriMock.pickFolder,
    vaultApi: {
      ...actual.vaultApi,
      listVaults: tauriMock.listVaults,
      getDefaultVaultPath: tauriMock.getDefaultVaultPath,
      createVault: tauriMock.createVault,
      openVault: tauriMock.openVault,
    },
  };
});

// The App owns the title bar, but window chrome is irrelevant for these
// orchestration tests and must not reach the real Tauri window API.
vi.mock("@/shared/lib/window", () => ({
  useWindowControls: () => ({
    maximized: false,
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
  }),
}));

const defaultPath = "/home/souris/SourisBoard";

const vault: VaultSummary = {
  id: "vault-1",
  name: "Personal",
  path: "/home/souris/Vaults/Personal",
  lastOpenedAt: "2026-01-15T10:00:00.000Z",
};

function renderApp() {
  return render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
}

function resetTauriMocks(): void {
  tauriMock.isTauri = true;
  tauriMock.pickFolder.mockReset();
  tauriMock.listVaults.mockReset();
  tauriMock.getDefaultVaultPath.mockReset();
  tauriMock.createVault.mockReset();
  tauriMock.openVault.mockReset();

  tauriMock.pickFolder.mockResolvedValue(null);
  tauriMock.listVaults.mockResolvedValue([]);
  tauriMock.getDefaultVaultPath.mockResolvedValue(defaultPath);
}

beforeEach(async () => {
  resetTauriMocks();
  localStorage.clear();
  window.history.replaceState({}, "", "/");
  await i18n.changeLanguage("en");
});

function dispatchContextMenu(target: Element): boolean {
  const event = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function appendContextMenuFixture(element: HTMLElement): HTMLElement {
  element.dataset.ctxTest = "true";
  document.body.appendChild(element);
  return element;
}

function pressHideSidebarShortcut(metaKey = false): void {
  fireEvent.keyDown(document.body, {
    key: "\\",
    code: "Backslash",
    ctrlKey: !metaKey,
    metaKey,
    bubbles: true,
  });
}

const restoreSidebarName = /show sidebar|expand sidebar/i;

afterEach(async () => {
  cleanup();
  document
    .querySelectorAll("[data-ctx-test]")
    .forEach((element) => element.remove());
  window.history.replaceState({}, "", "/");
  localStorage.clear();
  await i18n.changeLanguage("en");
});

describe("App", () => {
  it("loads recent vaults and the default path through the Tauri bridge", async () => {
    tauriMock.listVaults.mockResolvedValue([vault]);

    renderApp();

    expect(await screen.findByRole("button", { name: /Personal/ })).toBeInTheDocument();
    expect(
      screen.getByText(`It will be created at ${defaultPath}`),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Recent vaults" }),
    ).toBeInTheDocument();
    expect(tauriMock.listVaults).toHaveBeenCalledTimes(1);
    expect(tauriMock.getDefaultVaultPath).toHaveBeenCalledTimes(1);
  });

  it("renders onboarding when there is no active vault", async () => {
    renderApp();

    expect(await screen.findByText("No recent vaults yet.")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "SourisBoard",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "SourisBoard" }),
    ).not.toBeInTheDocument();
  });

  it("does not call the Tauri bridge outside the desktop shell", async () => {
    tauriMock.isTauri = false;

    renderApp();

    expect(await screen.findByRole("status")).toHaveTextContent(
      "This feature is only available in the desktop app.",
    );
    expect(tauriMock.listVaults).not.toHaveBeenCalled();
    expect(tauriMock.getDefaultVaultPath).not.toHaveBeenCalled();
  });

  it("falls back to a generic message when vault loading fails unexpectedly", async () => {
    tauriMock.listVaults.mockRejectedValue(new Error("unexpected_failure"));

    renderApp();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The operation could not be completed.",
    );
  });

  it("returns to an idle state when the folder picker is cancelled", async () => {
    const user = userEvent.setup();
    tauriMock.listVaults.mockResolvedValue([vault]);
    tauriMock.pickFolder.mockResolvedValue(null);

    renderApp();

    await screen.findByRole("button", { name: /Personal/ });
    await user.click(screen.getByRole("button", { name: "Open vault" }));

    await waitFor(() => {
      expect(tauriMock.pickFolder).toHaveBeenCalledWith(defaultPath);
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open vault" })).toBeEnabled();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "SourisBoard" }),
    ).not.toBeInTheDocument();
  });

  it("creates a chosen folder and falls back to the default vault name", async () => {
    const user = userEvent.setup();
    const rootVault: VaultSummary = {
      ...vault,
      id: "vault-root",
      name: "SourisBoard",
      path: "/",
    };
    tauriMock.pickFolder.mockResolvedValue("/");
    tauriMock.createVault.mockResolvedValue(rootVault);

    renderApp();

    await user.click(await screen.findByRole("button", { name: "Create vault" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "SourisBoard" }),
    ).toBeInTheDocument();
    expect(tauriMock.pickFolder).toHaveBeenCalledWith(defaultPath);
    expect(tauriMock.createVault).toHaveBeenCalledWith("/", "SourisBoard");
  });

  it("opens a folder chosen by the user", async () => {
    const user = userEvent.setup();
    const pickedVault: VaultSummary = {
      ...vault,
      id: "vault-picked",
      name: "Picked",
      path: "/home/souris/Vaults/Picked",
    };
    tauriMock.pickFolder.mockResolvedValue(pickedVault.path);
    tauriMock.openVault.mockResolvedValue(pickedVault);

    renderApp();

    await user.click(await screen.findByRole("button", { name: "Open vault" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Picked" }),
    ).toBeInTheDocument();
    expect(tauriMock.pickFolder).toHaveBeenCalledWith(defaultPath);
    expect(tauriMock.openVault).toHaveBeenCalledWith(pickedVault.path);
  });

  it("reports create failures that are not vault_exists", async () => {
    const user = userEvent.setup();
    tauriMock.createVault.mockRejectedValue(new Error("permission_denied"));

    renderApp();

    await user.click(
      await screen.findByRole("button", { name: "Create default vault" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission to access that folder.",
    );
    expect(tauriMock.openVault).not.toHaveBeenCalled();
  });

  it("ignores create default until a default path is available", async () => {
    const user = userEvent.setup();
    tauriMock.listVaults.mockResolvedValue([vault]);
    tauriMock.getDefaultVaultPath.mockResolvedValue("");

    renderApp();

    await screen.findByRole("button", { name: /Personal/ });
    await user.click(screen.getByRole("button", { name: "Create default vault" }));

    expect(tauriMock.createVault).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "SourisBoard",
      }),
    ).toBeInTheDocument();
  });

  it("renders the workspace after opening a recent vault", async () => {
    const user = userEvent.setup();
    tauriMock.listVaults.mockResolvedValue([vault]);
    tauriMock.openVault.mockResolvedValue(vault);

    renderApp();

    await user.click(await screen.findByRole("button", { name: /Personal/ }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Personal" }),
    ).toBeInTheDocument();
    const noteListToggle = screen.getByRole("button", {
      name: "Show note list",
    });
    expect(noteListToggle).toHaveAttribute("aria-pressed", "false");
    await user.click(noteListToggle);
    expect(
      await screen.findByRole("complementary", { name: "Notes" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "SourisBoard" })).toBeInTheDocument();
    expect(tauriMock.openVault).toHaveBeenCalledWith(vault.path);
  });

  it("opens the existing vault when creating reports vault_exists", async () => {
    const user = userEvent.setup();
    const existingPath = "/home/souris/Vaults/Existing";
    const existingVault: VaultSummary = {
      ...vault,
      id: "vault-existing",
      name: "Existing",
      path: existingPath,
    };

    tauriMock.getDefaultVaultPath.mockResolvedValue(existingPath);
    tauriMock.createVault.mockRejectedValue(new Error("vault_exists"));
    tauriMock.openVault.mockResolvedValue(existingVault);

    renderApp();

    await user.click(
      await screen.findByRole("button", { name: "Create default vault" }),
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: "Existing" }),
    ).toBeInTheDocument();
    expect(tauriMock.createVault).toHaveBeenCalledWith(existingPath, "Existing");
    expect(tauriMock.openVault).toHaveBeenCalledWith(existingPath);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("maps vault_not_found to a translated alert instead of opening", async () => {
    const user = userEvent.setup();
    tauriMock.listVaults.mockResolvedValue([vault]);
    tauriMock.openVault.mockRejectedValue(new Error("vault_not_found"));

    renderApp();

    await user.click(await screen.findByRole("button", { name: /Personal/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No vault was found in that folder.",
    );
    expect(
      screen.queryByRole("navigation", { name: "SourisBoard" }),
    ).not.toBeInTheDocument();
  });

  it("opens the settings dialog from the workspace sidebar", async () => {
    const user = userEvent.setup();
    tauriMock.listVaults.mockResolvedValue([vault]);
    tauriMock.openVault.mockResolvedValue(vault);

    renderApp();

    await user.click(await screen.findByRole("button", { name: /Personal/ }));
    await screen.findByRole("heading", { level: 1, name: "Personal" });

    await user.click(screen.getByRole("button", { name: "Settings" }));

    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(dialog).toHaveAccessibleDescription("Appearance");
    expect(screen.getByRole("heading", { name: "Theme" })).toBeInTheDocument();
  });

  it("suppresses the native WebKit context menu on non-editable UI", async () => {
    renderApp();

    const button = await screen.findByRole("button", { name: "Create vault" });
    expect(dispatchContextMenu(button)).toBe(true);

    const panel = appendContextMenuFixture(document.createElement("div"));
    expect(dispatchContextMenu(panel)).toBe(true);
  });

  it("suppresses the native WebKit context menu inside contenteditable fields", async () => {
    renderApp();
    await screen.findByRole("button", { name: "Create vault" });

    const editable = appendContextMenuFixture(document.createElement("div"));
    editable.setAttribute("contenteditable", "true");
    const nested = document.createElement("strong");
    nested.textContent = "Nested";
    editable.appendChild(nested);

    expect(dispatchContextMenu(editable)).toBe(true);
    expect(dispatchContextMenu(nested)).toBe(true);
  });

  it("keeps native text editing context menus inside input and textarea fields", async () => {
    renderApp();
    await screen.findByRole("button", { name: "Create vault" });

    const input = appendContextMenuFixture(document.createElement("input"));
    const textarea = appendContextMenuFixture(
      document.createElement("textarea"),
    );

    expect(dispatchContextMenu(input)).toBe(false);
    expect(dispatchContextMenu(textarea)).toBe(false);
  });

  it("opens the global command palette with Ctrl+K and Cmd+K from any section", async () => {
    const user = userEvent.setup();
    tauriMock.listVaults.mockResolvedValue([vault]);
    tauriMock.openVault.mockResolvedValue(vault);

    renderApp();

    await user.click(await screen.findByRole("button", { name: /Personal/ }));
    await screen.findByRole("heading", { level: 1, name: "Personal" });

    await user.keyboard("{Control>}k{/Control}");
    expect(
      await screen.findByRole("dialog", { name: "Command palette" }),
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Command palette" }),
      ).not.toBeInTheDocument();
    });

    const navigation = screen.getByRole("navigation", { name: "SourisBoard" });
    await user.click(within(navigation).getByRole("button", { name: "Graph" }));
    await screen.findByRole("heading", { level: 1, name: "Graph" });

    await user.keyboard("{Meta>}k{/Meta}");
    expect(
      await screen.findByRole("dialog", { name: "Command palette" }),
    ).toBeInTheDocument();
  });

  it("hides the sidebar with Ctrl+\\ and restores it with the same shortcut", async () => {
    const user = userEvent.setup();
    tauriMock.listVaults.mockResolvedValue([vault]);
    tauriMock.openVault.mockResolvedValue(vault);

    renderApp();

    await user.click(await screen.findByRole("button", { name: /Personal/ }));
    await screen.findByRole("heading", { level: 1, name: "Personal" });
    expect(
      screen.getByRole("navigation", { name: "SourisBoard" }),
    ).toBeInTheDocument();

    pressHideSidebarShortcut();

    await waitFor(() => {
      expect(
        screen.queryByRole("navigation", { name: "SourisBoard" }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: restoreSidebarName })).toBeInTheDocument();

    pressHideSidebarShortcut();

    await waitFor(() => {
      expect(
        screen.getByRole("navigation", { name: "SourisBoard" }),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: restoreSidebarName }),
    ).not.toBeInTheDocument();
  });

  it("hides the sidebar with Cmd+\\ and restores it from the titlebar button", async () => {
    const user = userEvent.setup();
    tauriMock.listVaults.mockResolvedValue([vault]);
    tauriMock.openVault.mockResolvedValue(vault);

    renderApp();

    await user.click(await screen.findByRole("button", { name: /Personal/ }));
    await screen.findByRole("heading", { level: 1, name: "Personal" });

    pressHideSidebarShortcut(true);

    const restoreButton = await screen.findByRole("button", {
      name: restoreSidebarName,
    });
    expect(
      screen.queryByRole("navigation", { name: "SourisBoard" }),
    ).not.toBeInTheDocument();

    await user.click(restoreButton);

    expect(
      screen.getByRole("navigation", { name: "SourisBoard" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: restoreSidebarName }),
    ).not.toBeInTheDocument();
  });

  it("renders the UI Lab when ?lab=1 is present", async () => {
    window.history.replaceState({}, "", "/?lab=1");

    renderApp();
    await act(async () => {
      await Promise.resolve();
    });

    expect(
      await screen.findByRole("heading", { level: 1, name: "UI Lab" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        level: 1,
        name: "SourisBoard",
      }),
    ).not.toBeInTheDocument();
  });

  it("opens Settings with Ctrl+,", async () => {
    renderApp();
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.keyDown(document.body, {
      key: ",",
      ctrlKey: true,
      bubbles: true,
    });

    expect(
      await screen.findByRole("dialog", { name: "Settings" }),
    ).toBeInTheDocument();
  });
});

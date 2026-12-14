import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DriveModule from "@/features/drive/api/drive";
import type {
  DriveConflict,
  DriveConflictResolution,
  DriveEventHandlers,
  DriveRemoteVault,
  DriveSelection,
  DriveSettings,
  DriveStatus,
  DriveSyncPreview,
  DriveVaultSync,
} from "@/features/drive/api/drive";
import type * as TauriModule from "@/shared/lib/tauri";
import i18n from "@/i18n";
import { DriveWorkspace } from "@/features/drive/DriveWorkspace";

const tauriState = vi.hoisted(() => ({ isTauri: true }));

const driveMocks = vi.hoisted(() => ({
  getSettings: vi.fn<() => Promise<DriveSettings>>(),
  setCustomClient: vi.fn<(clientId: string, clientSecret: string) => Promise<void>>(),
  clearCustomClient: vi.fn<() => Promise<void>>(),
  connect: vi.fn<() => Promise<DriveStatus>>(),
  disconnect: vi.fn<() => Promise<void>>(),
  getStatus: vi.fn<() => Promise<DriveStatus>>(),
  status: vi.fn<() => Promise<DriveStatus>>(),
  getSelection: vi.fn<() => Promise<DriveSelection>>(),
  setSelection: vi.fn<(paths: string[]) => Promise<void>>(),
  getVaultSync: vi.fn<() => Promise<DriveVaultSync>>(),
  setVaultSync: vi.fn<(enabled: boolean) => Promise<DriveVaultSync>>(),
  syncNow: vi.fn<() => Promise<DriveStatus>>(),
  previewSync: vi.fn<() => Promise<DriveSyncPreview>>(),
  pullNow: vi.fn<() => Promise<DriveStatus>>(),
  pushNow: vi.fn<() => Promise<DriveStatus>>(),
  downloadFile: vi.fn<(path: string) => Promise<DriveStatus>>(),
  listRemoteVaults: vi.fn<() => Promise<DriveRemoteVault[]>>(),
  defaultImportPath: vi.fn<(vaultName: string) => Promise<string>>(),
  importVault: vi.fn<
    (folderId: string, vaultName: string, localPath: string) => Promise<TauriModule.VaultSummary>
  >(),
  getConflicts: vi.fn<() => Promise<DriveConflict[]>>(),
  resolveConflict: vi.fn<
    (path: string, resolution: DriveConflictResolution) => Promise<void>
  >(),
  subscribe: vi.fn<(handlers: DriveEventHandlers) => Promise<() => void>>(),
  handlers: null as DriveEventHandlers | null,
  unsubscribe: vi.fn(),
}));

vi.mock("@/shared/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof TauriModule>();

  return {
    ...actual,
    get isTauri() {
      return tauriState.isTauri;
    },
  };
});

vi.mock("@/features/drive/api/drive", async (importOriginal) => {
  const actual = await importOriginal<typeof DriveModule>();

  return {
    ...actual,
    driveApi: {
      getSettings: driveMocks.getSettings,
      setCustomClient: driveMocks.setCustomClient,
      clearCustomClient: driveMocks.clearCustomClient,
      connect: driveMocks.connect,
      disconnect: driveMocks.disconnect,
      getStatus: driveMocks.getStatus,
      status: driveMocks.status,
      getSelection: driveMocks.getSelection,
      setSelection: driveMocks.setSelection,
      getVaultSync: driveMocks.getVaultSync,
      setVaultSync: driveMocks.setVaultSync,
      syncNow: driveMocks.syncNow,
      previewSync: driveMocks.previewSync,
      pullNow: driveMocks.pullNow,
      pushNow: driveMocks.pushNow,
      downloadFile: driveMocks.downloadFile,
      listRemoteVaults: driveMocks.listRemoteVaults,
      defaultImportPath: driveMocks.defaultImportPath,
      importVault: driveMocks.importVault,
      getConflicts: driveMocks.getConflicts,
      resolveConflict: driveMocks.resolveConflict,
    },
    subscribeToDriveEvents: driveMocks.subscribe,
  };
});

const connectedStatus: DriveStatus = {
  connected: true,
  email: "user@example.com",
  quotaUsed: 1073741824,
  quotaTotal: 2147483648,
  lastSyncAt: "2024-06-15T12:00:00.000Z",
  syncing: false,
  error: null,
};

const disconnectedStatus: DriveStatus = {
  connected: false,
  email: null,
  quotaUsed: null,
  quotaTotal: null,
  lastSyncAt: null,
  syncing: false,
  error: null,
};

const conflict: DriveConflict = {
  path: "notes/alpha.md",
  conflictPath: "notes/alpha (conflict).md",
  reason: "both_modified",
};

function renderWorkspace() {
  return render(<DriveWorkspace />);
}

function card(name: string): HTMLElement {
  const heading = screen.getByRole("heading", { name });
  const section = heading.closest("section");
  if (!section) {
    throw new Error(`Could not find the card for ${name}`);
  }
  return section as HTMLElement;
}

async function waitForEventHandlers(): Promise<DriveEventHandlers> {
  await waitFor(() => {
    expect(driveMocks.handlers).not.toBeNull();
  });
  if (!driveMocks.handlers) {
    throw new Error("Drive event handlers were not registered");
  }
  return driveMocks.handlers;
}

beforeEach(async () => {
  tauriState.isTauri = true;
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value: true,
  });
  localStorage.clear();

  driveMocks.getSettings.mockReset();
  driveMocks.setCustomClient.mockReset();
  driveMocks.clearCustomClient.mockReset();
  driveMocks.connect.mockReset();
  driveMocks.disconnect.mockReset();
  driveMocks.getStatus.mockReset();
  driveMocks.status.mockReset();
  driveMocks.getSelection.mockReset();
  driveMocks.setSelection.mockReset();
  driveMocks.getVaultSync.mockReset();
  driveMocks.setVaultSync.mockReset();
  driveMocks.syncNow.mockReset();
  driveMocks.previewSync.mockReset();
  driveMocks.pullNow.mockReset();
  driveMocks.pushNow.mockReset();
  driveMocks.downloadFile.mockReset();
  driveMocks.listRemoteVaults.mockReset();
  driveMocks.defaultImportPath.mockReset();
  driveMocks.importVault.mockReset();
  driveMocks.getConflicts.mockReset();
  driveMocks.resolveConflict.mockReset();
  driveMocks.subscribe.mockReset();
  driveMocks.unsubscribe.mockReset();

  driveMocks.getSettings.mockResolvedValue({
    clientConfigured: true,
    customClient: false,
  });
  driveMocks.setCustomClient.mockResolvedValue(undefined);
  driveMocks.clearCustomClient.mockResolvedValue(undefined);
  driveMocks.connect.mockResolvedValue(connectedStatus);
  driveMocks.disconnect.mockResolvedValue(undefined);
  driveMocks.getStatus.mockResolvedValue(connectedStatus);
  driveMocks.status.mockResolvedValue(connectedStatus);
  driveMocks.getSelection.mockResolvedValue({ paths: ["notes", "drawings"] });
  driveMocks.setSelection.mockResolvedValue(undefined);
  driveMocks.syncNow.mockResolvedValue(connectedStatus);
  driveMocks.previewSync.mockResolvedValue({
    incoming: 0,
    outgoing: 0,
    conflicts: 0,
    items: [],
  });
  driveMocks.pullNow.mockResolvedValue(connectedStatus);
  driveMocks.pushNow.mockResolvedValue(connectedStatus);
  driveMocks.downloadFile.mockResolvedValue(connectedStatus);
  driveMocks.listRemoteVaults.mockResolvedValue([]);
  driveMocks.defaultImportPath.mockResolvedValue("/home/souris/Documents/SourisBoard/Vault");
  driveMocks.getVaultSync.mockResolvedValue({
    vaultId: "vault-1",
    vaultName: "Notes",
    vaultPath: "/home/souris/Vaults/Notes",
    enabled: true,
    remoteFolderPath: "SourisBoard/Notes",
  });
  driveMocks.setVaultSync.mockImplementation(async (enabled) => ({
    vaultId: "vault-1",
    vaultName: "Notes",
    vaultPath: "/home/souris/Vaults/Notes",
    enabled,
    remoteFolderPath: "SourisBoard/Notes",
  }));
  driveMocks.syncNow.mockResolvedValue(connectedStatus);
  driveMocks.getConflicts.mockResolvedValue([]);
  driveMocks.resolveConflict.mockResolvedValue(undefined);
  driveMocks.handlers = null;
  driveMocks.subscribe.mockImplementation(async (handlers) => {
    driveMocks.handlers = handlers;
    return driveMocks.unsubscribe;
  });

  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value: true,
  });
  await i18n.changeLanguage("en");
  localStorage.clear();
});

describe("DriveWorkspace", () => {
  it("shows the desktop-only state outside Tauri without calling the bridge", () => {
    tauriState.isTauri = false;
    renderWorkspace();

    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Google Drive is available in the desktop app",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Open SourisBoard with Tauri to connect a Google account and sync your vault.",
      ),
    ).toBeInTheDocument();
    expect(driveMocks.getSettings).not.toHaveBeenCalled();
    expect(driveMocks.getStatus).not.toHaveBeenCalled();
    expect(driveMocks.subscribe).not.toHaveBeenCalled();
  });

  it("shows a loading state while Drive settings load", async () => {
    let resolveSettings: ((value: DriveSettings) => void) | undefined;
    driveMocks.getSettings.mockReturnValueOnce(
      new Promise<DriveSettings>((resolve) => {
        resolveSettings = resolve;
      }),
    );
    renderWorkspace();

    expect(screen.getByText("Loading Drive settings…")).toBeInTheDocument();

    act(() => {
      resolveSettings?.({ clientConfigured: true, customClient: false });
    });

    expect(
      await screen.findByText("Signed in as user@example.com"),
    ).toBeInTheDocument();
  });

  it("renders a connected account, quota, selection, and sync state", async () => {
    renderWorkspace();

    expect(
      await screen.findByText("Signed in as user@example.com"),
    ).toBeInTheDocument();

    const connection = card("Connection");
    expect(within(connection).getByText("Connected")).toBeInTheDocument();
    expect(
      within(connection).getByText("Built-in OAuth client configured"),
    ).toBeInTheDocument();
    expect(within(connection).queryByText("client-123")).not.toBeInTheDocument();
    expect(
      within(connection).queryByDisplayValue("client-123"),
    ).not.toBeInTheDocument();
    expect(
      within(connection).getByRole("button", { name: "Advanced" }),
    ).toBeInTheDocument();
    expect(
      within(connection).getByRole("button", { name: "Disconnect" }),
    ).toBeInTheDocument();

    const storage = card("Storage");
    expect(
      within(storage).getByText("1 GB of 2 GB used"),
    ).toBeInTheDocument();
    expect(within(storage).getByText("50% used")).toBeInTheDocument();
    expect(
      within(storage).getByRole("progressbar", { name: "Storage" }),
    ).toHaveAttribute("aria-valuenow", "50");
    expect(within(storage).getByText(/2024/)).toBeInTheDocument();

    const selection = card("Folders to sync");
    expect(
      within(selection).getByRole("checkbox", { name: /Notes/ }),
    ).toBeChecked();
    expect(
      within(selection).getByRole("checkbox", { name: /Drawings/ }),
    ).toBeChecked();
    expect(
      within(selection).getByRole("checkbox", { name: /Canvases/ }),
    ).not.toBeChecked();
    expect(
      within(selection).getByRole("checkbox", { name: "All folders" }),
    ).toBePartiallyChecked();

    const sync = card("Sync");
    expect(
      within(sync).getByRole("button", { name: "Sync now" }),
    ).toBeEnabled();
    expect(within(sync).getByText("No sync has run yet.")).toBeInTheDocument();

    expect(driveMocks.subscribe).toHaveBeenCalledTimes(1);
  });

  it("clears a custom OAuth client without exposing it", async () => {
    const user = userEvent.setup();
    driveMocks.getSettings.mockResolvedValue({
      clientConfigured: true,
      customClient: true,
    });
    driveMocks.getStatus.mockResolvedValue(disconnectedStatus);
    renderWorkspace();

    await screen.findByText("No Google account is connected yet.");
    const connection = card("Connection");
    expect(
      within(connection).getByText("Custom OAuth client configured"),
    ).toBeInTheDocument();
    await user.click(
      within(connection).getByRole("button", { name: "Advanced" }),
    );
    await user.click(
      within(connection).getByRole("button", {
        name: "Use built-in OAuth client",
      }),
    );

    await waitFor(() => {
      expect(driveMocks.clearCustomClient).toHaveBeenCalledTimes(1);
    });
  });

  it("saves a custom OAuth client and connects", async () => {
    const user = userEvent.setup();
    driveMocks.getSettings
      .mockResolvedValueOnce({ clientConfigured: false, customClient: false })
      .mockResolvedValue({ clientConfigured: true, customClient: true });
    driveMocks.getStatus.mockResolvedValue(disconnectedStatus);
    driveMocks.getSelection.mockResolvedValue({ paths: [] });
    renderWorkspace();

    await screen.findByText("No Google account is connected yet.");
    const connection = card("Connection");
    const save = within(connection).getByRole("button", {
      name: "Save custom client",
    });
    const connect = within(connection).getByRole("button", {
      name: "Connect Google Drive",
    });
    expect(connect).toBeDisabled();

    await user.click(save);
    expect(await within(connection).findByRole("alert")).toHaveTextContent(
      "Enter an OAuth client ID before connecting.",
    );
    expect(driveMocks.setCustomClient).not.toHaveBeenCalled();

    await user.type(
      within(connection).getByLabelText("OAuth client ID"),
      "  client-abc  ",
    );
    await user.type(
      within(connection).getByLabelText("OAuth client secret"),
      "  secret-xyz  ",
    );
    await user.click(save);

    await waitFor(() => {
      expect(driveMocks.setCustomClient).toHaveBeenCalledWith(
        "client-abc",
        "secret-xyz",
      );
    });
    expect(
      await within(connection).findByText("Custom OAuth client configured"),
    ).toBeInTheDocument();
    expect(within(connection).queryByText("client-abc")).not.toBeInTheDocument();
    expect(
      within(connection).queryByDisplayValue("secret-xyz"),
    ).not.toBeInTheDocument();

    await user.click(
      within(connection).getByRole("button", { name: "Connect Google Drive" }),
    );

    await waitFor(() => {
      expect(driveMocks.connect).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findByText("Signed in as user@example.com"),
    ).toBeInTheDocument();
  });

  it("reports a custom client save failure without exposing the secret", async () => {
    const user = userEvent.setup();
    driveMocks.getSettings.mockResolvedValue({
      clientConfigured: false,
      customClient: false,
    });
    driveMocks.getStatus.mockResolvedValue(disconnectedStatus);
    driveMocks.setCustomClient.mockRejectedValueOnce("drive_error");
    renderWorkspace();

    await screen.findByText("No Google account is connected yet.");
    const connection = card("Connection");
    await user.type(
      within(connection).getByLabelText("OAuth client ID"),
      "client-bad",
    );
    await user.type(
      within(connection).getByLabelText("OAuth client secret"),
      "secret-bad",
    );
    await user.click(
      within(connection).getByRole("button", { name: "Save custom client" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Google Drive could not complete the request.",
    );
    expect(within(connection).queryByText("secret-bad")).not.toBeInTheDocument();
  });

  it("reports a connect failure using the mapped error", async () => {
    const user = userEvent.setup();
    driveMocks.getStatus
      .mockResolvedValueOnce(disconnectedStatus)
      .mockResolvedValue(disconnectedStatus);
    driveMocks.connect.mockRejectedValueOnce("missing_client_id");
    renderWorkspace();

    await screen.findByText("No Google account is connected yet.");
    await user.click(
      await screen.findByRole("button", { name: "Connect Google Drive" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Add a Google OAuth client ID before connecting.",
    );
  });

  it("disconnects and refreshes the status", async () => {
    const user = userEvent.setup();
    driveMocks.getStatus
      .mockResolvedValueOnce(connectedStatus)
      .mockResolvedValueOnce(disconnectedStatus);
    renderWorkspace();

    await screen.findByText("Signed in as user@example.com");
    await user.click(screen.getByRole("button", { name: "Disconnect" }));

    await waitFor(() => {
      expect(driveMocks.disconnect).toHaveBeenCalledTimes(1);
    });
    expect(driveMocks.getStatus).toHaveBeenCalledTimes(2);
    expect(
      await screen.findByRole("button", { name: "Connect Google Drive" }),
    ).toBeInTheDocument();
  });

  it("reports a disconnect failure", async () => {
    const user = userEvent.setup();
    driveMocks.disconnect.mockRejectedValueOnce("forbidden");
    renderWorkspace();

    await screen.findByText("Signed in as user@example.com");
    await user.click(screen.getByRole("button", { name: "Disconnect" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Google Drive denied access to this file or folder.",
    );
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
  });

  it("toggles folder selection and saves it", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await screen.findByText("Signed in as user@example.com");
    const selection = card("Folders to sync");
    const save = within(selection).getByRole("button", {
      name: "Save selection",
    });
    expect(save).toBeDisabled();
    expect(within(selection).getByText("No changes to save.")).toBeInTheDocument();

    await user.click(
      within(selection).getByRole("checkbox", { name: /Canvases/ }),
    );
    expect(save).toBeEnabled();

    await user.click(save);

    await waitFor(() => {
      expect(driveMocks.setSelection).toHaveBeenCalledWith([
        "notes",
        "drawings",
        "canvases",
      ]);
    });
    expect(
      await within(selection).findByText("Selection saved."),
    ).toBeInTheDocument();
    expect(save).toBeDisabled();

    const all = within(selection).getByRole("checkbox", {
      name: "All folders",
    });
    await user.click(all);

    expect(
      within(selection).getByRole("checkbox", { name: /Assets/ }),
    ).toBeChecked();
    expect(all).toBeChecked();
    expect(save).toBeEnabled();
  });

  it("reports a selection save failure", async () => {
    const user = userEvent.setup();
    driveMocks.setSelection.mockRejectedValueOnce("drive_error");
    renderWorkspace();

    await screen.findByText("Signed in as user@example.com");
    const selection = card("Folders to sync");
    await user.click(
      within(selection).getByRole("checkbox", { name: /Assets/ }),
    );
    await user.click(
      within(selection).getByRole("button", { name: "Save selection" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Google Drive could not complete the request.",
    );
    expect(
      within(selection).queryByText("Selection saved."),
    ).not.toBeInTheDocument();
  });

  it("starts a sync, renders progress events, and shows the done summary", async () => {
    const user = userEvent.setup();
    let resolveSync: ((status: DriveStatus) => void) | undefined;
    driveMocks.syncNow.mockReturnValueOnce(
      new Promise<DriveStatus>((resolve) => {
        resolveSync = resolve;
      }),
    );
    renderWorkspace();

    await screen.findByText("Signed in as user@example.com");
    const sync = card("Sync");
    expect(
      within(sync).getByRole("button", { name: "Sync now" }),
    ).toBeEnabled();

    await user.click(within(sync).getByRole("button", { name: "Sync now" }));

    expect(
      await within(sync).findByRole("button", { name: "Syncing…" }),
    ).toBeDisabled();
    expect(driveMocks.syncNow).toHaveBeenCalledTimes(1);

    act(() => {
      resolveSync?.(connectedStatus);
    });

    const handlers = await waitForEventHandlers();

    act(() => {
      handlers.onProgress?.({
        phase: "uploading",
        path: "notes/alpha.md",
        done: 2,
        total: 4,
      });
    });

    expect(within(sync).getByText("Uploading…")).toBeInTheDocument();
    expect(within(sync).getByText("2 of 4")).toBeInTheDocument();
    expect(within(sync).getByText("50%")).toBeInTheDocument();
    expect(within(sync).getByText("notes/alpha.md")).toBeInTheDocument();

    act(() => {
      handlers.onDone?.({
        uploaded: 7,
        downloaded: 5,
        conflicts: 3,
        errors: 2,
      });
    });

    expect(within(sync).queryByText("notes/alpha.md")).not.toBeInTheDocument();
    expect(within(sync).getByText("7")).toBeInTheDocument();
    expect(within(sync).getByText("5")).toBeInTheDocument();
    expect(within(sync).getByText("3")).toBeInTheDocument();
    expect(within(sync).getByText("2")).toBeInTheDocument();
    expect(
      within(sync).queryByText("No sync has run yet."),
    ).not.toBeInTheDocument();
  });

  it("renders drive errors from the event bridge", async () => {
    renderWorkspace();
    await screen.findByText("Signed in as user@example.com");
    const handlers = await waitForEventHandlers();

    act(() => {
      handlers.onError?.({ code: "rate_limited", message: "slow down" });
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Google Drive is rate limiting requests. Wait a moment and try again.",
    );
    expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled();
  });

  it("refreshes conflicts when the event bridge reports one", async () => {
    renderWorkspace();
    await screen.findByText("Signed in as user@example.com");
    const handlers = await waitForEventHandlers();
    const calls = driveMocks.getConflicts.mock.calls.length;

    act(() => {
      handlers.onConflict?.(conflict);
    });

    await waitFor(() => {
      expect(driveMocks.getConflicts.mock.calls.length).toBeGreaterThan(calls);
    });
  });

  it.each([
    ["Keep local", "keepLocal"],
    ["Keep remote", "keepRemote"],
    ["Keep both", "keepBoth"],
  ] as const)(
    "resolves a conflict with %s",
    async (label, resolution) => {
      const user = userEvent.setup();
      driveMocks.getConflicts
        .mockResolvedValueOnce([conflict])
        .mockResolvedValue([]);
      renderWorkspace();

      expect(await screen.findByText("notes/alpha.md")).toBeInTheDocument();
      const conflicts = card("Conflicts");
      expect(
        within(conflicts).getByText("Both sides modified the file"),
      ).toBeInTheDocument();
      expect(
        within(conflicts).getByText("notes/alpha (conflict).md"),
      ).toBeInTheDocument();

      await user.click(within(conflicts).getByRole("button", { name: label }));

      await waitFor(() => {
        expect(driveMocks.resolveConflict).toHaveBeenCalledWith(
          conflict.path,
          resolution,
        );
      });
      expect(
        await within(conflicts).findByText("No conflicts. Everything is in sync."),
      ).toBeInTheDocument();
    },
  );

  it("shows a conflict resolution error and keeps the conflict", async () => {
    const user = userEvent.setup();
    driveMocks.getConflicts.mockResolvedValue([conflict]);
    driveMocks.resolveConflict.mockRejectedValueOnce("forbidden");
    renderWorkspace();

    await screen.findByText("notes/alpha.md");
    const conflicts = card("Conflicts");
    await user.click(
      within(conflicts).getByRole("button", { name: "Keep remote" }),
    );

    expect(
      await within(conflicts).findByRole("alert"),
    ).toHaveTextContent("Google Drive denied access to this file or folder.");
    expect(within(conflicts).getByText("notes/alpha.md")).toBeInTheDocument();
  });

  it("shows the offline banner and disables Drive actions", async () => {
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: false,
    });
    renderWorkspace();

    expect(
      await screen.findByText(
        "You are offline. Drive actions will resume when the connection returns.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Disconnect" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sync now" })).toBeDisabled();

    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });
    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => {
      expect(
        screen.queryByText(
          "You are offline. Drive actions will resume when the connection returns.",
        ),
      ).not.toBeInTheDocument();
    });
  });

  it("renders a backend status error inside the connection card", async () => {
    driveMocks.getStatus.mockResolvedValue({
      ...connectedStatus,
      error: "token_expired",
    });
    renderWorkspace();

    expect(
      await screen.findByText(
        "Your Google session expired. Reconnect Google Drive.",
      ),
    ).toBeInTheDocument();
  });

  it("renders unknown quota and never-synced states", async () => {
    driveMocks.getStatus.mockResolvedValue({
      ...connectedStatus,
      quotaUsed: null,
      quotaTotal: null,
      lastSyncAt: null,
    });
    renderWorkspace();

    await screen.findByText("Signed in as user@example.com");
    const storage = card("Storage");
    expect(within(storage).getByText("Quota unavailable")).toBeInTheDocument();
    expect(within(storage).getByText("Never")).toBeInTheDocument();
    expect(
      within(storage).getByRole("progressbar", { name: "Storage" }),
    ).not.toHaveAttribute("aria-valuenow");
  });

  it("shows the no-conflicts empty state after the initial load", async () => {
    driveMocks.getConflicts.mockResolvedValue([]);
    renderWorkspace();

    await screen.findByText("Signed in as user@example.com");
    expect(
      await screen.findByText("No conflicts. Everything is in sync."),
    ).toBeInTheDocument();
  });

  it("renders the Drive workspace in Spanish", async () => {
    await i18n.changeLanguage("es");
    renderWorkspace();

    expect(
      await screen.findByText("Sesión iniciada como user@example.com"),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Conexión" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Almacenamiento" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Carpetas para sincronizar" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Sincronización" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Conflictos" }),
    ).toBeInTheDocument();
    expect(screen.getByText("1 GB de 2 GB usados")).toBeInTheDocument();
  });

  it("asks for per-vault confirmation before syncing a new vault to Drive", async () => {
    const user = userEvent.setup();
    driveMocks.getVaultSync.mockResolvedValueOnce({
      vaultId: "vault-2",
      vaultName: "Work",
      vaultPath: "/home/souris/Vaults/Work",
      enabled: false,
      remoteFolderPath: "SourisBoard/Work",
    });
    driveMocks.setVaultSync.mockResolvedValueOnce({
      vaultId: "vault-2",
      vaultName: "Work",
      vaultPath: "/home/souris/Vaults/Work",
      enabled: true,
      remoteFolderPath: "SourisBoard/Work",
    });

    renderWorkspace();

    expect(
      await screen.findByRole("heading", { name: "Sync “Work” to Google Drive?" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sync now" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Yes, sync this vault" }));

    expect(driveMocks.setVaultSync).toHaveBeenCalledWith(true);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled();
    });
  });

  it("shows pending changes, safe conflict note, Pull/Push actions, and per-file download", async () => {
    const user = userEvent.setup();
    driveMocks.previewSync.mockResolvedValue({
      incoming: 1,
      outgoing: 1,
      conflicts: 0,
      items: [
        { path: "notes/from-cloud.md", direction: "download" },
        { path: "notes/local-draft.md", direction: "upload" },
      ],
    });

    renderWorkspace();

    expect(
      await screen.findByText(/SourisBoard never overwrites it: it saves a conflict copy/i),
    ).toBeInTheDocument();

    const pendingList = await screen.findByRole("list", { name: "Pending changes" });
    expect(within(pendingList).getByText("notes/from-cloud.md")).toBeInTheDocument();
    expect(within(pendingList).getByText("notes/local-draft.md")).toBeInTheDocument();

    await user.click(within(pendingList).getByRole("button", { name: "Download" }));
    expect(driveMocks.downloadFile).toHaveBeenCalledWith("notes/from-cloud.md");

    await user.click(screen.getByRole("button", { name: /Pull/ }));
    expect(driveMocks.pullNow).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /Push/ }));
    expect(driveMocks.pushNow).toHaveBeenCalledTimes(1);
  });

  it("lists remote vaults on Google Drive and imports one to the chosen local location", async () => {
    const user = userEvent.setup();
    const onVaultImported = vi.fn();
    const importedVault: TauriModule.VaultSummary = {
      id: "vault-remote-1",
      name: "SecondBrain",
      path: "/home/souris/Documents/SourisBoard/SecondBrain",
      lastOpenedAt: "2026-12-14T12:00:00.000Z",
    };
    driveMocks.listRemoteVaults.mockResolvedValue([
      {
        id: "folder-1",
        name: "SecondBrain",
        remoteFolderPath: "SourisBoard/SecondBrain",
        linkedVaultId: null,
      },
    ]);
    driveMocks.defaultImportPath.mockResolvedValue(
      "/home/souris/Documents/SourisBoard/SecondBrain",
    );
    driveMocks.importVault.mockResolvedValue(importedVault);

    render(<DriveWorkspace onVaultImported={onVaultImported} />);

    const bringButton = await screen.findByRole("button", {
      name: "Bring to this device",
    });
    await user.click(bringButton);

    const dialog = await screen.findByRole("dialog", {
      name: "Save “SecondBrain” on this device",
    });
    expect(
      await within(dialog).findByText(
        "/home/souris/Documents/SourisBoard/SecondBrain",
      ),
    ).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole("button", { name: "Download & open vault" }),
    );

    await waitFor(() => {
      expect(driveMocks.importVault).toHaveBeenCalledWith(
        "folder-1",
        "SecondBrain",
        "/home/souris/Documents/SourisBoard/SecondBrain",
      );
    });
    expect(onVaultImported).toHaveBeenCalledWith(importedVault);
  });
});

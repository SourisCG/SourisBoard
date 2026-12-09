export interface VaultSummary {
  id: string;
  name: string;
  path: string;
  lastOpenedAt: string;
}

export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!isTauri) {
    throw new Error("not_tauri");
  }
  const { invoke: tauriInvoke } = await import("@tauri-apps/api/core");
  return tauriInvoke<T>(command, args);
}

export const vaultApi = {
  getDefaultVaultPath(): Promise<string> {
    return invoke<string>("get_default_vault_path");
  },
  listVaults(): Promise<VaultSummary[]> {
    return invoke<VaultSummary[]>("list_vaults");
  },
  createVault(path: string, name: string): Promise<VaultSummary> {
    return invoke<VaultSummary>("create_vault", { path, name });
  },
  openVault(path: string): Promise<VaultSummary> {
    return invoke<VaultSummary>("open_vault", { path });
  },
  removeVault(id: string): Promise<void> {
    return invoke<void>("remove_vault", { id });
  },
  moveVault(id: string, newPath: string): Promise<VaultSummary> {
    return invoke<VaultSummary>("move_vault", { id, newPath });
  },
  getActiveVault(): Promise<VaultSummary | null> {
    return invoke<VaultSummary | null>("get_active_vault");
  },
};

export async function pickFolder(
  defaultPath?: string,
): Promise<string | null> {
  if (!isTauri) {
    return null;
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: true,
    multiple: false,
    defaultPath,
    title: "SourisBoard",
  });
  return typeof selected === "string" ? selected : null;
}

export function errorCode(error: unknown): string {
  if (typeof error === "string") {
    return error;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "generic";
}

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TitleBar } from "@/components/TitleBar";
import { Sidebar } from "@/components/Sidebar";
import { SettingsDialog } from "@/components/SettingsDialog";
import { Onboarding } from "@/pages/Onboarding";
import { Workspace } from "@/pages/Workspace";
import { UiLab } from "@/pages/UiLab";
import { useTheme } from "@/lib/theme";
import {
  errorCode,
  isTauri,
  pickFolder,
  vaultApi,
  type VaultSummary,
} from "@/lib/tauri";
import styles from "./App.module.css";

const ERROR_KEYS: Record<string, string> = {
  vault_exists: "vaultExists",
  vault_not_found: "vaultNotFound",
  invalid_vault: "invalidVault",
  permission_denied: "permissionDenied",
  path_not_found: "pathNotFound",
  not_tauri: "notTauri",
};

function toErrorKey(code: string): string {
  return ERROR_KEYS[code] ?? "generic";
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? "";
}

function upsertVault(list: VaultSummary[], vault: VaultSummary): VaultSummary[] {
  const next = list.filter((item) => item.id !== vault.id);
  next.unshift(vault);
  return next;
}

export function App() {
  const { t } = useTranslation();
  const { preference, setPreference } = useTheme();
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [activeVault, setActiveVault] = useState<VaultSummary | null>(null);
  const [defaultPath, setDefaultPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newNoteRequest, setNewNoteRequest] = useState(0);
  const [searchRequest, setSearchRequest] = useState(0);

  const isLab = new URLSearchParams(window.location.search).get("lab") === "1";

  useEffect(() => {
    if (!isTauri) {
      return;
    }
    let disposed = false;
    void (async () => {
      try {
        const [list, path] = await Promise.all([
          vaultApi.listVaults(),
          vaultApi.getDefaultVaultPath(),
        ]);
        if (!disposed) {
          setVaults(list);
          setDefaultPath(path);
        }
      } catch (cause) {
        if (!disposed) {
          setError(toErrorKey(errorCode(cause)));
        }
      }
    })();
    return () => {
      disposed = true;
    };
  }, []);

  const runVaultAction = useCallback(
    async (action: () => Promise<VaultSummary | null>) => {
      setBusy(true);
      setError(null);
      try {
        const vault = await action();
        if (vault) {
          setActiveVault(vault);
          setVaults((current) => upsertVault(current, vault));
        }
      } catch (cause) {
        setError(toErrorKey(errorCode(cause)));
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const createIn = useCallback(
    async (path: string) => {
      const name = basename(path) || t("vault.defaultName");
      try {
        return await vaultApi.createVault(path, name);
      } catch (cause) {
        if (errorCode(cause) === "vault_exists") {
          return vaultApi.openVault(path);
        }
        throw cause;
      }
    },
    [t],
  );

  const handleCreateDefault = useCallback(() => {
    if (!defaultPath) {
      return;
    }
    void runVaultAction(() => createIn(defaultPath));
  }, [createIn, defaultPath, runVaultAction]);

  const handleCreateCustom = useCallback(() => {
    void runVaultAction(async () => {
      const selected = await pickFolder(defaultPath ?? undefined);
      return selected ? createIn(selected) : null;
    });
  }, [createIn, defaultPath, runVaultAction]);

  const handleOpenExisting = useCallback(() => {
    void runVaultAction(async () => {
      const selected = await pickFolder(defaultPath ?? undefined);
      return selected ? vaultApi.openVault(selected) : null;
    });
  }, [defaultPath, runVaultAction]);

  const handleOpenVault = useCallback(
    (vault: VaultSummary) => {
      void runVaultAction(() => vaultApi.openVault(vault.path));
    },
    [runVaultAction],
  );

  return (
    <div className={styles.app}>
      <TitleBar vaultName={activeVault?.name} />
      <div className={styles.body}>
        {isLab ? (
          <UiLab />
        ) : activeVault ? (
          <>
            <Sidebar
              vault={activeVault}
              onOpenSettings={() => setSettingsOpen(true)}
              onNewNote={() => setNewNoteRequest((value) => value + 1)}
              onSearch={() => setSearchRequest((value) => value + 1)}
            />
            <Workspace
              vault={activeVault}
              newNoteRequest={newNoteRequest}
              searchRequest={searchRequest}
            />
          </>
        ) : (
          <Onboarding
            vaults={vaults}
            defaultPath={defaultPath}
            busy={busy}
            errorCode={error}
            onCreateDefault={handleCreateDefault}
            onCreateCustom={handleCreateCustom}
            onOpenExisting={handleOpenExisting}
            onOpenVault={handleOpenVault}
          />
        )}
      </div>
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        theme={preference}
        onThemeChange={setPreference}
      />
    </div>
  );
}

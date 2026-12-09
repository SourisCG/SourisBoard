import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TitleBar } from "@/components/TitleBar";
import { Sidebar } from "@/components/Sidebar";
import type { SidebarSection } from "@/components/Sidebar";
import { SettingsDialog } from "@/components/SettingsDialog";
import { Onboarding } from "@/pages/Onboarding";
import { Workspace } from "@/pages/Workspace";
import {
  DrawingsWorkspace,
  type DocumentWorkspaceHandle,
} from "@/pages/DrawingsWorkspace";
import { CanvasWorkspace } from "@/pages/CanvasWorkspace";
import { DriveWorkspace } from "@/pages/DriveWorkspace";
import { UiLab } from "@/pages/UiLab";
import type { OpenDocumentRequest } from "@/lib/documents";
import { Star, Tag } from "lucide-react";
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
  const [section, setSection] = useState<SidebarSection>("notes");
  const [newNoteRequest, setNewNoteRequest] = useState(0);
  const [searchRequest, setSearchRequest] = useState(0);
  const [noteOpenRequest, setNoteOpenRequest] = useState<OpenDocumentRequest | null>(
    null,
  );
  const [drawingOpenRequest, setDrawingOpenRequest] =
    useState<OpenDocumentRequest | null>(null);
  const drawingsRef = useRef<DocumentWorkspaceHandle>(null);
  const canvasesRef = useRef<DocumentWorkspaceHandle>(null);
  const openRequestNonceRef = useRef(0);
  const pendingNewNoteRef = useRef(false);
  const pendingSearchRef = useRef(false);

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

  const flushSection = useCallback(async (target: SidebarSection) => {
    if (target === "drawings") {
      return (await drawingsRef.current?.flush()) ?? true;
    }
    if (target === "canvases") {
      return (await canvasesRef.current?.flush()) ?? true;
    }
    return true;
  }, []);

  const handleNavigate = useCallback(
    (next: SidebarSection) => {
      void (async () => {
        if (next === section) {
          return;
        }
        if (!(await flushSection(section))) {
          return;
        }
        if (next !== "notes") {
          setNoteOpenRequest(null);
        }
        if (next !== "drawings") {
          setDrawingOpenRequest(null);
        }
        setSection(next);
      })();
    },
    [flushSection, section],
  );

  const handleNewNote = useCallback(() => {
    void (async () => {
      if (section === "notes") {
        setNewNoteRequest((value) => value + 1);
        return;
      }
      if (!(await flushSection(section))) {
        return;
      }
      pendingNewNoteRef.current = true;
      setSection("notes");
    })();
  }, [flushSection, section]);

  const handleSearch = useCallback(() => {
    void (async () => {
      if (section === "notes") {
        setSearchRequest((value) => value + 1);
        return;
      }
      if (!(await flushSection(section))) {
        return;
      }
      pendingSearchRef.current = true;
      setSection("notes");
    })();
  }, [flushSection, section]);

  useEffect(() => {
    if (section !== "notes") {
      return;
    }
    if (pendingNewNoteRef.current) {
      pendingNewNoteRef.current = false;
      setNewNoteRequest((value) => value + 1);
    }
    if (pendingSearchRef.current) {
      pendingSearchRef.current = false;
      setSearchRequest((value) => value + 1);
    }
  }, [section]);

  const nextOpenRequest = useCallback(
    (path: string, title: string): OpenDocumentRequest => {
      openRequestNonceRef.current += 1;
      return { path, title, nonce: openRequestNonceRef.current };
    },
    [],
  );

  const handleOpenNoteFromCanvas = useCallback(
    (path: string, title: string) => {
      setNoteOpenRequest(nextOpenRequest(path, title));
      setSection("notes");
    },
    [nextOpenRequest],
  );

  const handleOpenDrawingFromCanvas = useCallback(
    (path: string, title: string) => {
      setDrawingOpenRequest(nextOpenRequest(path, title));
      setSection("drawings");
    },
    [nextOpenRequest],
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
              activeSection={section}
              onNavigate={handleNavigate}
              onOpenSettings={() => setSettingsOpen(true)}
              onNewNote={handleNewNote}
              onSearch={handleSearch}
            />
            {section === "drawings" ? (
              <DrawingsWorkspace
                key={activeVault.id}
                ref={drawingsRef}
                vault={activeVault}
                openRequest={drawingOpenRequest}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            ) : section === "canvases" ? (
              <CanvasWorkspace
                key={activeVault.id}
                ref={canvasesRef}
                vault={activeVault}
                onOpenNote={handleOpenNoteFromCanvas}
                onOpenDrawing={handleOpenDrawingFromCanvas}
              />
            ) : section === "drive" ? (
              <DriveWorkspace key={activeVault.id} />
            ) : section === "favorites" || section === "tags" ? (
              <CollectionPlaceholder section={section} />
            ) : (
              <Workspace
                vault={activeVault}
                newNoteRequest={newNoteRequest}
                searchRequest={searchRequest}
                openNoteRequest={noteOpenRequest}
              />
            )}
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

function CollectionPlaceholder({ section }: { section: "favorites" | "tags" }) {
  const { t } = useTranslation();
  const Icon = section === "favorites" ? Star : Tag;

  return (
    <main className={styles.collection} aria-labelledby="collection-title">
      <span className={styles.collectionIcon} aria-hidden="true">
        <Icon />
      </span>
      <h1 id="collection-title">{t(`${section}.title`)}</h1>
      <h2>{t(`${section}.emptyTitle`)}</h2>
      <p>{t(`${section}.emptyBody`)}</p>
    </main>
  );
}

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TitleBar } from "@/shared/layout/TitleBar";
import { Sidebar } from "@/shared/layout/Sidebar";
import type { SidebarSection } from "@/shared/layout/Sidebar";
import { SettingsDialog } from "@/shared/layout/SettingsDialog";
import { VaultsDialog } from "@/shared/layout/VaultsDialog";
import { Dialog } from "@/shared/ui/Dialog";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { Onboarding } from "@/features/onboarding/Onboarding";
import { Workspace } from "@/features/notes/Workspace";
import type { DocumentWorkspaceHandle } from "@/features/drawings/DrawingsWorkspace";
import { CommandPalette } from "@/shared/layout/CommandPalette";

const DrawingsWorkspace = lazy(() =>
  import("@/features/drawings/DrawingsWorkspace").then((mod) => ({
    default: mod.DrawingsWorkspace,
  })),
);
const CanvasWorkspace = lazy(() =>
  import("@/features/canvas/CanvasWorkspace").then((mod) => ({
    default: mod.CanvasWorkspace,
  })),
);
const DriveWorkspace = lazy(() =>
  import("@/features/drive/DriveWorkspace").then((mod) => ({
    default: mod.DriveWorkspace,
  })),
);
const GraphWorkspace = lazy(() =>
  import("@/features/graph/GraphWorkspace").then((mod) => ({
    default: mod.GraphWorkspace,
  })),
);
const UiLab = lazy(() =>
  import("@/features/onboarding/UiLab").then((mod) => ({
    default: mod.UiLab,
  })),
);
const Collections = lazy(() =>
  import("@/features/collections/Collections").then((mod) => ({
    default: mod.Collections,
  })),
);
import {
  canvasesApi,
  drawingsApi,
  hasOpenDialog,
  type FileSummary,
  type OpenDocumentRequest,
} from "@/shared/documents/documents";
import { noteErrorKey, notesApi, type NoteSummary } from "@/features/notes/notes";
import { hydrateCollabSettingsFromBackend } from "@/features/drawings/collabSettings";
import {
  driveApi,
  driveErrorKey,
  subscribeToDriveEvents,
  type DriveStatus,
  type DriveSyncPreview,
  type DriveVaultSync,
} from "@/features/drive/drive";
import { LoaderCircle, X } from "lucide-react";
import { cx } from "@/shared/lib/cx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { useTheme } from "@/shared/lib/theme";
import {
  errorCode,
  isTauri,
  pickFolder,
  vaultApi,
  type VaultSummary,
} from "@/shared/lib/tauri";
import styles from "@/app/App.module.css";

const ERROR_KEYS: Record<string, string> = {
  vault_exists: "vaultExists",
  vault_not_found: "vaultNotFound",
  invalid_vault: "invalidVault",
  invalid_name: "invalidVaultName",
  permission_denied: "permissionDenied",
  path_not_found: "pathNotFound",
  io_error: "vaultIoError",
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

function replaceVault(list: VaultSummary[], vault: VaultSummary): VaultSummary[] {
  if (!list.some((item) => item.id === vault.id)) {
    return upsertVault(list, vault);
  }
  return list.map((item) => (item.id === vault.id ? vault : item));
}

interface VaultActionOptions {
  successKey?: string;
  notifyOnCancel?: boolean;
  refreshList?: boolean;
}

interface VaultActionResult {
  ok: boolean;
  vault: VaultSummary | null;
}

export function App() {
  const { t } = useTranslation();
  const { preference, setPreference } = useTheme();
  const isLab = new URLSearchParams(window.location.search).get("lab") === "1";
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [activeVault, setActiveVault] = useState<VaultSummary | null>(null);
  const [defaultPath, setDefaultPath] = useState<string | null>(null);
  const [booting, setBooting] = useState(isTauri && !isLab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successKey, setSuccessKey] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<VaultSummary | null>(null);
  const [vaultsOpen, setVaultsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [section, setSection] = useState<SidebarSection>("notes");
  const [mountedSections, setMountedSections] = useState<SidebarSection[]>(["notes"]);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [driveStatus, setDriveStatus] = useState<DriveStatus | null>(null);
  const [driveVaultSync, setDriveVaultSync] = useState<DriveVaultSync | null>(null);
  const [drivePreview, setDrivePreview] = useState<DriveSyncPreview | null>(null);
  const [driveChecking, setDriveChecking] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const isNarrow = useMediaQuery("(max-width: 900px)");
  const [newNoteRequest, setNewNoteRequest] = useState(0);
  const [newDrawingRequest, setNewDrawingRequest] = useState(0);
  const [newCanvasRequest, setNewCanvasRequest] = useState(0);
  const [listPanelRequest, setListPanelRequest] = useState(0);
  const [searchRequest, setSearchRequest] = useState(0);
  const [noteOpenRequest, setNoteOpenRequest] = useState<OpenDocumentRequest | null>(
    null,
  );
  const [drawingOpenRequest, setDrawingOpenRequest] =
    useState<OpenDocumentRequest | null>(null);
  const [canvasOpenRequest, setCanvasOpenRequest] =
    useState<OpenDocumentRequest | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteNotes, setPaletteNotes] = useState<NoteSummary[]>([]);
  const [paletteDrawings, setPaletteDrawings] = useState<FileSummary[]>([]);
  const [paletteCanvases, setPaletteCanvases] = useState<FileSummary[]>([]);
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [paletteError, setPaletteError] = useState<string | null>(null);
  const notesRef = useRef<DocumentWorkspaceHandle>(null);
  const drawingsRef = useRef<DocumentWorkspaceHandle>(null);
  const canvasesRef = useRef<DocumentWorkspaceHandle>(null);
  const busyRef = useRef(false);
  const openRequestNonceRef = useRef(0);
  const pendingNewNoteRef = useRef(false);
  const pendingNewDrawingRef = useRef(false);
  const pendingNewCanvasRef = useRef(false);
  const pendingSearchRef = useRef(false);
  const mountedSectionsRef = useRef(mountedSections);
  mountedSectionsRef.current = mountedSections;

  useEffect(() => {
    setMountedSections(["notes"]);
  }, [activeVault?.id, activeVault?.path]);

  useEffect(() => {
    if (section !== "notes" && section !== "drawings" && section !== "canvases") {
      return;
    }
    const alreadyMounted = mountedSectionsRef.current.includes(section);
    if (!alreadyMounted) {
      setMountedSections((prev) =>
        prev.includes(section) ? prev : [...prev, section],
      );
      return;
    }
    if (section === "drawings" || section === "canvases") {
      const id = window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event("resize"));
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [section]);

  useEffect(() => {
    if (!isTauri || isLab) {
      setBooting(false);
      return;
    }
    let disposed = false;
    void (async () => {
      let restored: VaultSummary | null = null;
      try {
        restored = await vaultApi.getActiveVault();
      } catch (cause) {
        const code = errorCode(cause);
        if (!disposed && code !== "not_tauri") {
          setError(toErrorKey(code));
        }
      }

      try {
        const [listResult, pathResult] = await Promise.allSettled([
          vaultApi.listVaults(),
          vaultApi.getDefaultVaultPath(),
        ]);
        if (disposed) {
          return;
        }

        if (listResult.status === "fulfilled") {
          const list = Array.isArray(listResult.value) ? listResult.value : [];
          setVaults(restored ? upsertVault(list, restored) : list);
        } else {
          setError(toErrorKey(errorCode(listResult.reason)));
          if (restored) {
            setVaults((current) => upsertVault(current, restored));
          }
        }

        if (pathResult.status === "fulfilled") {
          setDefaultPath(pathResult.value);
        } else {
          setError(toErrorKey(errorCode(pathResult.reason)));
        }

        if (restored) {
          setActiveVault(restored);
        }
      } finally {
        if (!disposed) {
          setBooting(false);
        }
      }
    })();
    return () => {
      disposed = true;
    };
  }, [isLab]);

  useEffect(() => {
    if (!successKey) {
      return;
    }
    const timer = window.setTimeout(() => setSuccessKey(null), 4000);
    return () => window.clearTimeout(timer);
  }, [successKey]);

  useEffect(() => {
    setNoteOpenRequest(null);
    setDrawingOpenRequest(null);
    setCanvasOpenRequest(null);
  }, [activeVault?.id, activeVault?.path]);

  useEffect(() => {
    if (!isTauri) {
      return;
    }
    void hydrateCollabSettingsFromBackend().catch(() => undefined);
  }, []);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  const checkDrivePreview = useCallback(async () => {
    if (!isTauri || !activeVault || !driveStatus?.connected || !driveVaultSync?.enabled) {
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return;
    }
    setDriveChecking(true);
    try {
      const next = await driveApi.previewSync();
      setDrivePreview(next);
    } catch {
      // Keep the previous indicator state when a background check fails.
    } finally {
      setDriveChecking(false);
    }
  }, [activeVault, driveStatus?.connected, driveVaultSync?.enabled]);

  useEffect(() => {
    if (!isTauri) {
      return;
    }
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    const refresh = () => {
      void driveApi
        .getStatus()
        .then((status) => {
          if (!disposed) {
            setDriveStatus(status);
          }
        })
        .catch(() => undefined);
      if (activeVault) {
        void driveApi
          .getVaultSync()
          .then((vaultSync) => {
            if (!disposed) {
              setDriveVaultSync(vaultSync);
            }
          })
          .catch(() => undefined);
      }
    };
    const onDone = () => {
      refresh();
      void checkDrivePreview();
    };
    refresh();
    void subscribeToDriveEvents({ onDone, onError: refresh }).then(
      (stop) => {
        if (disposed) {
          stop();
        } else {
          unsubscribe = stop;
        }
      },
    );
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [activeVault, checkDrivePreview]);

  useEffect(() => {
    if (!isTauri || !activeVault || !driveStatus?.connected) {
      setDriveVaultSync(null);
      setDrivePreview(null);
      return;
    }
    let cancelled = false;
    void driveApi
      .getVaultSync()
      .then((next) => {
        if (!cancelled) {
          setDriveVaultSync(next);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDriveVaultSync(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeVault, driveStatus?.connected]);

  useEffect(() => {
    if (!isTauri || !activeVault || !driveStatus?.connected || !driveVaultSync?.enabled) {
      setDrivePreview(null);
      return;
    }
    void checkDrivePreview();
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void checkDrivePreview();
      }
    }, 180_000);
    return () => window.clearInterval(intervalId);
  }, [activeVault, checkDrivePreview, driveStatus?.connected, driveVaultSync?.enabled]);

  useEffect(() => {
    if (!isTauri || !activeVault || !driveStatus?.connected || !driveVaultSync?.enabled) {
      return;
    }
    let disposed = false;
    let timer: number | null = null;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("vault://changed", () => {
          if (disposed) {
            return;
          }
          if (timer !== null) {
            window.clearTimeout(timer);
          }
          timer = window.setTimeout(() => {
            timer = null;
            void checkDrivePreview();
          }, 5000);
        }),
      )
      .then((stop) => {
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      unlisten?.();
    };
  }, [activeVault, checkDrivePreview, driveStatus?.connected, driveVaultSync?.enabled]);

  useEffect(() => {
    if (isNarrow) {
      setSidebarHidden(true);
    }
  }, [isNarrow]);

  useEffect(() => {
    const handler = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      if (target.closest("input, textarea")) {
        return;
      }
      event.preventDefault();
    };
    document.addEventListener("contextmenu", handler);
    return () => document.removeEventListener("contextmenu", handler);
  }, []);

  useEffect(() => {
    if (!paletteOpen || !activeVault) {
      return;
    }
    let cancelled = false;
    setPaletteLoading(true);
    setPaletteError(null);
    void Promise.allSettled([
      notesApi.listNotes(),
      drawingsApi.listDrawings(),
      canvasesApi.listCanvases(),
    ]).then(([notesResult, drawingsResult, canvasesResult]) => {
      if (cancelled) {
        return;
      }
      if (notesResult.status === "fulfilled") {
        setPaletteNotes(notesResult.value);
      }
      if (drawingsResult.status === "fulfilled") {
        setPaletteDrawings(drawingsResult.value);
      }
      if (canvasesResult.status === "fulfilled") {
        setPaletteCanvases(canvasesResult.value);
      }
      const failure = [notesResult, drawingsResult, canvasesResult].find(
        (result) => result.status === "rejected",
      );
      if (failure && failure.status === "rejected") {
        const key = noteErrorKey(failure.reason);
        setPaletteError(key === "notTauri" ? null : key);
      }
      setPaletteLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [paletteOpen, activeVault]);

  const flushSection = useCallback(async (target: SidebarSection) => {
    if (target === "notes") {
      return (await notesRef.current?.flush()) ?? true;
    }
    if (target === "drawings") {
      return (await drawingsRef.current?.flush()) ?? true;
    }
    if (target === "canvases") {
      return (await canvasesRef.current?.flush()) ?? true;
    }
    return true;
  }, []);

  const runVaultAction = useCallback(
    async (
      action: () => Promise<VaultSummary | null>,
      options: VaultActionOptions = {},
    ): Promise<VaultActionResult> => {
      if (busyRef.current) {
        return { ok: false, vault: null };
      }
      busyRef.current = true;
      setBusy(true);
      setError(null);
      setSuccessKey(null);
      try {
        if (!(await flushSection(section))) {
          return { ok: false, vault: null };
        }

        const vault = await action();
        if (vault) {
          setActiveVault(vault);
          setVaults((current) => upsertVault(current, vault));
          if (options.refreshList) {
            try {
              const list = await vaultApi.listVaults();
              if (Array.isArray(list)) {
                setVaults(replaceVault(list, vault));
              }
            } catch {
              // The local list already contains the updated vault.
            }
          }
        }

        if ((vault || options.notifyOnCancel) && options.successKey) {
          setSuccessKey(options.successKey);
        }
        return { ok: true, vault };
      } catch (cause) {
        setError(toErrorKey(errorCode(cause)));
        return { ok: false, vault: null };
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [flushSection, section],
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
    void runVaultAction(() => createIn(defaultPath), {
      successKey: "vault.created",
      refreshList: true,
    });
  }, [createIn, defaultPath, runVaultAction]);

  const handleCreateCustom = useCallback(() => {
    void runVaultAction(
      async () => {
        const selected = await pickFolder(defaultPath ?? undefined);
        return selected ? createIn(selected) : null;
      },
      { successKey: "vault.created", refreshList: true },
    );
  }, [createIn, defaultPath, runVaultAction]);

  const handleOpenExisting = useCallback(() => {
    void runVaultAction(
      async () => {
        const selected = await pickFolder(defaultPath ?? undefined);
        return selected ? vaultApi.openVault(selected) : null;
      },
      { successKey: "vault.opened", refreshList: true },
    );
  }, [defaultPath, runVaultAction]);

  const handleOpenVault = useCallback(
    (vault: VaultSummary) => {
      void runVaultAction(() => vaultApi.openVault(vault.path), {
        successKey: "vault.opened",
        refreshList: true,
      });
    },
    [runVaultAction],
  );

  const handleMoveVault = useCallback(() => {
    if (!activeVault) {
      return;
    }
    const id = activeVault.id;
    void runVaultAction(
      async () => {
        const selected = await pickFolder(defaultPath ?? undefined);
        return selected ? vaultApi.moveVault(id, selected) : null;
      },
      { successKey: "vault.moved", refreshList: true },
    );
  }, [activeVault, defaultPath, runVaultAction]);

  const handleRequestRemove = useCallback(() => {
    if (!activeVault || busyRef.current) {
      return;
    }
    setRemoveTarget(activeVault);
  }, [activeVault]);

  const handleRequestRemoveVault = useCallback((target: VaultSummary) => {
    if (busyRef.current) {
      return;
    }
    setRemoveTarget(target);
  }, []);

  const handleConfirmRemove = useCallback(() => {
    if (!removeTarget) {
      return;
    }
    const id = removeTarget.id;
    void (async () => {
      const result = await runVaultAction(
        async () => {
          await vaultApi.removeVault(id);
          return null;
        },
        { successKey: "vault.removed", notifyOnCancel: true },
      );
      if (result.ok) {
        setRemoveTarget(null);
        if (activeVault?.id === id) {
          setActiveVault(null);
        }
        setVaults((current) => current.filter((item) => item.id !== id));
      }
    })();
  }, [activeVault?.id, removeTarget, runVaultAction]);

  const handleCloseVault = useCallback(() => {
    if (!activeVault) {
      return;
    }
    void (async () => {
      const result = await runVaultAction(async () => null, {
        successKey: "vault.closed",
        notifyOnCancel: true,
      });
      if (result.ok) {
        setActiveVault(null);
      }
    })();
  }, [activeVault, runVaultAction]);

  const handleNavigate = useCallback(
    (next: SidebarSection) => {
      void (async () => {
        if (next === section) {
          if (next === "notes") {
            notesRef.current?.toggleListPanel?.();
          } else if (next === "drawings") {
            drawingsRef.current?.toggleListPanel?.();
          } else if (next === "canvases") {
            canvasesRef.current?.toggleListPanel?.();
          }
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
        if (next === "notes" || next === "drawings" || next === "canvases") {
          setListPanelRequest((value) => value + 1);
        }
        setSection(next);
      })();
    },
    [flushSection, section],
  );

  useEffect(() => {
    const sectionByDigit: Record<string, SidebarSection> = {
      "1": "notes",
      "2": "drawings",
      "3": "canvases",
      "4": "graph",
      "5": "favorites",
      "6": "drive",
    };

    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
        return;
      }
      if (!event.shiftKey && (event.key === "\\" || event.code === "Backslash")) {
        event.preventDefault();
        setSidebarHidden((value) => !value);
        return;
      }
      if (hasOpenDialog()) {
        return;
      }
      if (!event.shiftKey && event.key === ",") {
        event.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (!activeVault) {
        return;
      }
      if (event.shiftKey && event.key.toLowerCase() === "e") {
        event.preventDefault();
        if (section === "notes") {
          notesRef.current?.toggleListPanel?.();
        } else if (section === "drawings") {
          drawingsRef.current?.toggleListPanel?.();
        } else if (section === "canvases") {
          canvasesRef.current?.toggleListPanel?.();
        }
        return;
      }
      if (!event.shiftKey && event.key in sectionByDigit) {
        const targetSection = sectionByDigit[event.key];
        if (targetSection) {
          event.preventDefault();
          handleNavigate(targetSection);
        }
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [activeVault, handleNavigate, section]);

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
    if (section === "notes") {
      if (pendingNewNoteRef.current) {
        pendingNewNoteRef.current = false;
        setNewNoteRequest((value) => value + 1);
      }
      if (pendingSearchRef.current) {
        pendingSearchRef.current = false;
        setSearchRequest((value) => value + 1);
      }
    }
    if (section === "drawings" && pendingNewDrawingRef.current) {
      pendingNewDrawingRef.current = false;
      setNewDrawingRequest((value) => value + 1);
    }
    if (section === "canvases" && pendingNewCanvasRef.current) {
      pendingNewCanvasRef.current = false;
      setNewCanvasRequest((value) => value + 1);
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
      void (async () => {
        if (!(await flushSection(section))) {
          return;
        }
        setNoteOpenRequest(nextOpenRequest(path, title));
        setSection("notes");
      })();
    },
    [flushSection, nextOpenRequest, section],
  );

  const handleOpenDrawingFromCanvas = useCallback(
    (path: string, title: string) => {
      void (async () => {
        if (!(await flushSection(section))) {
          return;
        }
        setDrawingOpenRequest(nextOpenRequest(path, title));
        setSection("drawings");
      })();
    },
    [flushSection, nextOpenRequest, section],
  );

  const handleOpenCanvasFromPalette = useCallback(
    (path: string, title: string) => {
      void (async () => {
        if (!(await flushSection(section))) {
          return;
        }
        setCanvasOpenRequest(nextOpenRequest(path, title));
        setSection("canvases");
      })();
    },
    [flushSection, nextOpenRequest, section],
  );

  const handlePaletteCreateNote = useCallback(() => {
    handleNewNote();
  }, [handleNewNote]);

  const handlePaletteCreateDrawing = useCallback(() => {
    void (async () => {
      if (section === "drawings") {
        setNewDrawingRequest((value) => value + 1);
        return;
      }
      if (!(await flushSection(section))) {
        return;
      }
      pendingNewDrawingRef.current = true;
      setSection("drawings");
    })();
  }, [flushSection, section]);

  const handlePaletteCreateCanvas = useCallback(() => {
    void (async () => {
      if (section === "canvases") {
        setNewCanvasRequest((value) => value + 1);
        return;
      }
      if (!(await flushSection(section))) {
        return;
      }
      pendingNewCanvasRef.current = true;
      setSection("canvases");
    })();
  }, [flushSection, section]);

  const runDriveSyncAction = useCallback(
    async (kind: "sync" | "pull" | "push") => {
      if (!activeVault || driveBusy) {
        return;
      }
      setDriveBusy(true);
      setError(null);
      try {
        if (!(await flushSection(section))) {
          return;
        }
        const status =
          kind === "pull"
            ? await driveApi.pullNow()
            : kind === "push"
              ? await driveApi.pushNow()
              : await driveApi.syncNow();
        setDriveStatus(status);
        await checkDrivePreview();
      } catch (cause) {
        setError(driveErrorKey(cause));
      } finally {
        setDriveBusy(false);
      }
    },
    [activeVault, checkDrivePreview, driveBusy, flushSection, section],
  );

  const handleVaultImported = useCallback((vault: VaultSummary) => {
    setActiveVault(vault);
    setVaults((current) => upsertVault(current, vault));
    setSection("notes");
  }, []);

  const noticeIsError = Boolean(activeVault && error);
  const noticeVisible = Boolean(successKey || noticeIsError);
  const titleBarDriveSync =
    activeVault && driveStatus?.connected && driveVaultSync?.enabled
      ? {
          incoming: drivePreview?.incoming ?? 0,
          outgoing: drivePreview?.outgoing ?? 0,
          conflicts: drivePreview?.conflicts ?? 0,
          hasError: Boolean(driveStatus.error),
          syncing: driveBusy || Boolean(driveStatus.syncing),
          checking: driveChecking,
          offline: !online,
          onSync: () => {
            void runDriveSyncAction("sync");
          },
          onPull: () => {
            void runDriveSyncAction("pull");
          },
          onPush: () => {
            void runDriveSyncAction("push");
          },
          onCheck: () => {
            void checkDrivePreview();
          },
          onOpenDrive: () => handleNavigate("drive"),
        }
      : null;

  return (
    <div className={styles.app}>
      <TitleBar
        vaultName={activeVault?.name}
        sidebarHidden={Boolean(activeVault) && sidebarHidden}
        onToggleSidebar={() => setSidebarHidden(false)}
        onOpenVaults={!isLab && !booting ? () => setVaultsOpen(true) : undefined}
        vaultCount={vaults.length}
        driveSync={titleBarDriveSync}
      />
      {noticeVisible ? (
        <div
          className={cx(
            styles.notice,
            noticeIsError ? styles.noticeError : styles.noticeSuccess,
          )}
          role={noticeIsError ? "alert" : "status"}
        >
          <span className={styles.noticeText}>
            {noticeIsError
              ? t(`errors.${error}`, { defaultValue: t("errors.generic") })
              : successKey
                ? t(successKey)
                : null}
          </span>
          <IconButton
            label={t("common.close")}
            icon={<X aria-hidden="true" />}
            size="sm"
            onClick={() => {
              setError(null);
              setSuccessKey(null);
            }}
          />
        </div>
      ) : null}
      <div className={styles.body}>
        {isLab ? (
          <Suspense
            fallback={
              <main className={styles.boot} role="status" aria-live="polite">
                <LoaderCircle className={styles.bootSpinner} aria-hidden="true" />
                <span>{t("common.loading")}</span>
              </main>
            }
          >
            <UiLab />
          </Suspense>
        ) : booting ? (
          <main className={styles.boot} role="status" aria-live="polite">
            <LoaderCircle className={styles.bootSpinner} aria-hidden="true" />
            <span>{t("common.loading")}</span>
          </main>
        ) : activeVault ? (
          <>
            <Sidebar
              vault={activeVault}
              vaults={vaults}
              defaultPath={defaultPath || null}
              busy={busy}
              hidden={sidebarHidden}
              driveStatus={driveStatus}
              onHiddenChange={setSidebarHidden}
              activeSection={section}
              onNavigate={handleNavigate}
              onOpenSettings={() => setSettingsOpen(true)}
              onNewNote={handleNewNote}
              onSearch={handleSearch}
              onOpenVault={handleOpenVault}
              onCreateDefaultVault={handleCreateDefault}
              onCreateVault={handleCreateCustom}
              onOpenFolderAsVault={handleOpenExisting}
              onMoveVault={handleMoveVault}
              onRemoveVault={handleRequestRemove}
              onCloseVault={handleCloseVault}
              onOpenVaults={() => setVaultsOpen(true)}
            />
            {mountedSections.includes("notes") ? (
              <div
                className={cx(
                  styles.sectionPane,
                  section !== "notes" && styles.sectionPaneHidden,
                )}
              >
                <Workspace
                  key={`${activeVault.id}:${activeVault.path}`}
                  ref={notesRef}
                  vault={activeVault}
                  active={section === "notes"}
                  newNoteRequest={newNoteRequest}
                  searchRequest={searchRequest}
                  openNoteRequest={noteOpenRequest}
                  openListRequest={listPanelRequest}
                />
              </div>
            ) : null}
            {mountedSections.includes("drawings") ? (
              <div
                className={cx(
                  styles.sectionPane,
                  section !== "drawings" && styles.sectionPaneHidden,
                )}
              >
                <Suspense
                  fallback={
                    <main className={styles.boot} role="status" aria-live="polite">
                      <LoaderCircle className={styles.bootSpinner} aria-hidden="true" />
                      <span>{t("common.loading")}</span>
                    </main>
                  }
                >
                  <DrawingsWorkspace
                    key={`${activeVault.id}:${activeVault.path}`}
                    ref={drawingsRef}
                    vault={activeVault}
                    active={section === "drawings"}
                    openRequest={drawingOpenRequest}
                    newDrawingRequest={newDrawingRequest}
                    openListRequest={listPanelRequest}
                    onOpenSettings={() => setSettingsOpen(true)}
                  />
                </Suspense>
              </div>
            ) : null}
            {mountedSections.includes("canvases") ? (
              <div
                className={cx(
                  styles.sectionPane,
                  section !== "canvases" && styles.sectionPaneHidden,
                )}
              >
                <Suspense
                  fallback={
                    <main className={styles.boot} role="status" aria-live="polite">
                      <LoaderCircle className={styles.bootSpinner} aria-hidden="true" />
                      <span>{t("common.loading")}</span>
                    </main>
                  }
                >
                  <CanvasWorkspace
                    key={`${activeVault.id}:${activeVault.path}`}
                    ref={canvasesRef}
                    vault={activeVault}
                    active={section === "canvases"}
                    openRequest={canvasOpenRequest}
                    newCanvasRequest={newCanvasRequest}
                    openListRequest={listPanelRequest}
                    onOpenNote={handleOpenNoteFromCanvas}
                    onOpenDrawing={handleOpenDrawingFromCanvas}
                  />
                </Suspense>
              </div>
            ) : null}
            {section !== "notes" &&
            section !== "drawings" &&
            section !== "canvases" ? (
              <Suspense
                fallback={
                  <main className={styles.boot} role="status" aria-live="polite">
                    <LoaderCircle className={styles.bootSpinner} aria-hidden="true" />
                    <span>{t("common.loading")}</span>
                  </main>
                }
              >
                {section === "drive" ? (
                  <DriveWorkspace
                    key={`${activeVault.id}:${activeVault.path}`}
                    onVaultImported={handleVaultImported}
                    onVaultSyncChanged={setDriveVaultSync}
                    onStatusChanged={setDriveStatus}
                  />
                ) : section === "graph" ? (
                  <GraphWorkspace
                    key={`${activeVault.id}:${activeVault.path}`}
                    vault={activeVault}
                    onOpenNote={handleOpenNoteFromCanvas}
                  />
                ) : (
                  <Collections
                    vault={activeVault}
                    section={section}
                    onOpenNote={handleOpenNoteFromCanvas}
                  />
                )}
              </Suspense>
            ) : null}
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
            onOpenVaults={() => setVaultsOpen(true)}
            onRemoveVault={handleRequestRemoveVault}
          />
        )}
      </div>
      <Dialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open && busy) {
            return;
          }
          if (!open) {
            setRemoveTarget(null);
          }
        }}
        title={t("vault.removeTitle")}
        description={t("vault.removeDescription", {
          name: removeTarget?.name ?? "",
        })}
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setRemoveTarget(null)}
              disabled={busy}
            >
              {t("common.cancel")}
            </Button>
            <Button variant="danger" onClick={handleConfirmRemove} loading={busy}>
              {t("vault.removeConfirm")}
            </Button>
          </>
        }
      />
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        theme={preference}
        onThemeChange={setPreference}
      />
      <VaultsDialog
        open={vaultsOpen}
        onOpenChange={setVaultsOpen}
        vaults={vaults}
        activeVaultId={activeVault?.id ?? null}
        defaultPath={defaultPath}
        busy={busy}
        onOpenVault={handleOpenVault}
        onCreateDefault={handleCreateDefault}
        onCreateCustom={handleCreateCustom}
        onOpenExisting={handleOpenExisting}
        onRemoveVault={handleRequestRemoveVault}
      />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        notes={paletteNotes}
        drawings={paletteDrawings}
        canvases={paletteCanvases}
        loading={paletteLoading}
        errorKey={paletteError}
        onOpenNote={handleOpenNoteFromCanvas}
        onOpenDrawing={handleOpenDrawingFromCanvas}
        onOpenCanvas={handleOpenCanvasFromPalette}
        onCreateNote={handlePaletteCreateNote}
        onCreateDrawing={handlePaletteCreateDrawing}
        onCreateCanvas={handlePaletteCreateCanvas}
        onNavigate={handleNavigate}
        onDriveSync={
          titleBarDriveSync
            ? () => {
                void runDriveSyncAction("sync");
              }
            : undefined
        }
        onDrivePull={
          titleBarDriveSync
            ? () => {
                void runDriveSyncAction("pull");
              }
            : undefined
        }
        onDrivePush={
          titleBarDriveSync
            ? () => {
                void runDriveSyncAction("push");
              }
            : undefined
        }
      />
    </div>
  );
}

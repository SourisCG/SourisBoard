import { useCallback, useEffect, useState } from "react";
import {
  driveApi,
  driveErrorKey,
  subscribeToDriveEvents,
  type DriveStatus,
  type DriveSyncPreview,
  type DriveVaultSync,
} from "@/features/drive/api/drive";
import type { SidebarSection } from "@/shared/layout/Sidebar";
import type { TitleBarDriveSync } from "@/shared/layout/TitleBar";
import { isTauri, type VaultSummary } from "@/shared/lib/tauri";

export interface UseAppDriveSyncOptions {
  activeVault: VaultSummary | null;
  section: SidebarSection;
  flushSection: (section: SidebarSection) => Promise<boolean>;
  onNavigateDrive: () => void;
  onError: (errorKey: string | null) => void;
}

export function useAppDriveSync({
  activeVault,
  section,
  flushSection,
  onNavigateDrive,
  onError,
}: UseAppDriveSyncOptions) {
  const [driveStatus, setDriveStatus] = useState<DriveStatus | null>(null);
  const [driveVaultSync, setDriveVaultSync] = useState<DriveVaultSync | null>(null);
  const [drivePreview, setDrivePreview] = useState<DriveSyncPreview | null>(null);
  const [driveChecking, setDriveChecking] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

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
    void subscribeToDriveEvents({ onDone, onError: refresh }).then((stop) => {
      if (disposed) {
        stop();
      } else {
        unsubscribe = stop;
      }
    });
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

  const runDriveSyncAction = useCallback(
    async (kind: "sync" | "pull" | "push") => {
      if (!activeVault || driveBusy) {
        return;
      }
      setDriveBusy(true);
      onError(null);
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
        onError(driveErrorKey(cause));
      } finally {
        setDriveBusy(false);
      }
    },
    [activeVault, checkDrivePreview, driveBusy, flushSection, onError, section],
  );

  const titleBarDriveSync: TitleBarDriveSync | null =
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
          onOpenDrive: onNavigateDrive,
        }
      : null;

  return {
    driveStatus,
    setDriveStatus,
    setDriveVaultSync,
    runDriveSyncAction,
    titleBarDriveSync,
  };
}

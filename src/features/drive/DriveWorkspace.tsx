import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Cloud,
  CloudOff,
  LoaderCircle,
  RefreshCw,
  WifiOff,
  X,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { DriveConnectionCard } from "@/features/drive/components/DriveConnectionCard";
import { DriveCard } from "@/features/drive/components/DriveCard";
import { DriveStorageCard } from "@/features/drive/components/DriveStorageCard";
import { DriveSelectionCard } from "@/features/drive/components/DriveSelectionCard";
import { DriveSyncCard } from "@/features/drive/components/DriveSyncCard";
import { DriveRemoteVaultsCard } from "@/features/drive/components/DriveRemoteVaultsCard";
import {
  DriveConflictsCard,
  type DriveConflictResolver,
} from "@/features/drive/components/DriveConflictsCard";
import {
  driveApi,
  driveErrorKey,
  normalizeDriveSelection,
  subscribeToDriveEvents,
  type DriveConflict,
  type DriveConflictResolution,
  type DriveDoneSummary,
  type DriveProgress,
  type DriveRemoteVault,
  type DriveSettings,
  type DriveStatus,
  type DriveSyncPreview,
  type DriveVaultSync,
} from "@/features/drive/api/drive";
import { isTauri, type VaultSummary } from "@/shared/lib/tauri";
import styles from "@/features/drive/DriveWorkspace.module.css";

export interface DriveWorkspaceProps {
  onVaultImported?: (vault: VaultSummary) => void;
  onVaultSyncChanged?: (vaultSync: DriveVaultSync) => void;
  onStatusChanged?: (status: DriveStatus) => void;
}

function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return online;
}

export function DriveWorkspace({
  onVaultImported,
  onVaultSyncChanged,
  onStatusChanged,
}: DriveWorkspaceProps = {}) {
  const { t, i18n } = useTranslation();
  const online = useOnlineStatus();
  const locale = i18n.resolvedLanguage?.startsWith("es") ? "es-ES" : "en";

  const [settings, setSettings] = useState<DriveSettings | null>(null);
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [savedPaths, setSavedPaths] = useState<string[]>([]);
  const [conflicts, setConflicts] = useState<DriveConflict[]>([]);
  const [progress, setProgress] = useState<DriveProgress | null>(null);
  const [activity, setActivity] = useState<DriveDoneSummary | null>(null);
  const [loading, setLoading] = useState(isTauri);
  const [conflictsLoading, setConflictsLoading] = useState(isTauri);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [conflictsError, setConflictsError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [savingClientId, setSavingClientId] = useState(false);
  const [savingSelection, setSavingSelection] = useState(false);
  const [selectionSaved, setSelectionSaved] = useState(false);
  const [vaultSync, setVaultSync] = useState<DriveVaultSync | null>(null);
  const [savingVaultSync, setSavingVaultSync] = useState(false);
  const [localOnlyDismissed, setLocalOnlyDismissed] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [preview, setPreview] = useState<DriveSyncPreview | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
  const [remoteVaults, setRemoteVaults] = useState<DriveRemoteVault[]>([]);
  const [remoteVaultsLoading, setRemoteVaultsLoading] = useState(false);
  const [resolving, setResolving] = useState<DriveConflictResolver | null>(null);

  const refreshConflicts = useCallback(async () => {
    if (!isTauri) {
      return;
    }
    setConflictsLoading(true);
    setConflictsError(null);
    try {
      const next = await driveApi.getConflicts();
      setConflicts(next);
    } catch (cause) {
      setConflictsError(driveErrorKey(cause));
    } finally {
      setConflictsLoading(false);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!isTauri) {
      return;
    }
    try {
      const next = await driveApi.getStatus();
      setStatus(next);
      onStatusChanged?.(next);
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    }
  }, [onStatusChanged]);

  const refreshPreview = useCallback(async () => {
    if (!isTauri || typeof driveApi.previewSync !== "function") {
      return;
    }
    setChecking(true);
    try {
      const next = await driveApi.previewSync();
      setPreview(next);
    } catch {
      // Ignore preview failures when vault sync is disabled or offline.
    } finally {
      setChecking(false);
    }
  }, []);

  const refreshRemoteVaults = useCallback(async () => {
    if (!isTauri || typeof driveApi.listRemoteVaults !== "function") {
      return;
    }
    setRemoteVaultsLoading(true);
    try {
      const next = await driveApi.listRemoteVaults();
      setRemoteVaults(next);
    } catch {
      // Non-blocking: remote vault listing can be retried.
    } finally {
      setRemoteVaultsLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    if (!isTauri) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorKey(null);
    setConflictsLoading(true);
    const [
      settingsResult,
      statusResult,
      selectionResult,
      conflictsResult,
      vaultSyncResult,
    ] = await Promise.allSettled([
      driveApi.getSettings(),
      driveApi.getStatus(),
      driveApi.getSelection(),
      driveApi.getConflicts(),
      driveApi.getVaultSync(),
    ]);

    let firstError: unknown = null;

    if (settingsResult.status === "fulfilled") {
      setSettings(settingsResult.value);
    } else {
      firstError = settingsResult.reason;
    }

    if (statusResult.status === "fulfilled") {
      setStatus(statusResult.value);
      onStatusChanged?.(statusResult.value);
    } else {
      firstError ??= statusResult.reason;
    }

    if (selectionResult.status === "fulfilled") {
      const paths = normalizeDriveSelection(selectionResult.value.paths);
      setSelectedPaths(paths);
      setSavedPaths(paths);
      setSelectionSaved(false);
    } else {
      firstError ??= selectionResult.reason;
    }

    if (conflictsResult.status === "fulfilled") {
      setConflicts(conflictsResult.value);
      setConflictsError(null);
    } else {
      setConflictsError(driveErrorKey(conflictsResult.reason));
    }

    if (vaultSyncResult.status === "fulfilled") {
      setVaultSync(vaultSyncResult.value);
      setLocalOnlyDismissed(false);
      onVaultSyncChanged?.(vaultSyncResult.value);
    }

    if (firstError !== null) {
      setErrorKey(driveErrorKey(firstError));
    }
    setConflictsLoading(false);
    setLoading(false);

    if (
      statusResult.status === "fulfilled" &&
      statusResult.value.connected
    ) {
      void refreshRemoteVaults();
      if (vaultSyncResult.status === "fulfilled" && vaultSyncResult.value.enabled) {
        void refreshPreview();
      }
    }
  }, [onStatusChanged, onVaultSyncChanged, refreshPreview, refreshRemoteVaults]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!isTauri) {
      return;
    }
    let disposed = false;
    let unsubscribe: (() => void) | undefined;

    void subscribeToDriveEvents({
      onProgress: (next) => {
        setProgress(next);
        setStatus((current) => (current ? { ...current, syncing: true } : current));
      },
      onConflict: () => {
        void refreshConflicts();
      },
      onDone: (summary) => {
        setActivity({
          uploaded: summary?.uploaded ?? 0,
          downloaded: summary?.downloaded ?? 0,
          conflicts: summary?.conflicts ?? 0,
          errors: summary?.errors ?? 0,
        });
        setProgress(null);
        setSyncing(false);
        setStatus((current) => (current ? { ...current, syncing: false } : current));
        void refreshStatus();
        void refreshConflicts();
        void refreshPreview();
      },
      onError: (payload) => {
        setErrorKey(driveErrorKey(payload));
        setSyncing(false);
        setStatus((current) => (current ? { ...current, syncing: false } : current));
      },
    }).then((stop) => {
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
  }, [refreshConflicts, refreshPreview, refreshStatus]);

  const handleConnect = async () => {
    setConnecting(true);
    setErrorKey(null);
    try {
      const next = await driveApi.connect();
      setStatus(next);
      onStatusChanged?.(next);
      if (next.error) {
        setErrorKey(driveErrorKey(next.error));
      }
      void driveApi
        .getVaultSync()
        .then((nextVaultSync) => {
          setVaultSync(nextVaultSync);
          setLocalOnlyDismissed(false);
          onVaultSyncChanged?.(nextVaultSync);
          if (nextVaultSync.enabled) {
            void refreshPreview();
          }
        })
        .catch(() => undefined);
      void refreshRemoteVaults();
      void refreshConflicts();
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setErrorKey(null);
    try {
      await driveApi.disconnect();
      setProgress(null);
      const disconnectedStatus: DriveStatus = {
        connected: false,
        email: null,
        quotaUsed: null,
        quotaTotal: null,
        lastSyncAt: null,
        syncing: false,
        error: null,
      };
      setStatus(disconnectedStatus);
      onStatusChanged?.(disconnectedStatus);
      await refreshStatus();
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSaveCustomClient = async (
    clientId: string,
    clientSecret: string,
  ) => {
    setSavingClientId(true);
    setErrorKey(null);
    try {
      await driveApi.setCustomClient(clientId, clientSecret);
      await loadAll();
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setSavingClientId(false);
    }
  };

  const handleClearCustomClient = async () => {
    setSavingClientId(true);
    setErrorKey(null);
    try {
      await driveApi.clearCustomClient();
      await loadAll();
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setSavingClientId(false);
    }
  };

  const handleSelectionChange = (paths: string[]) => {
    setSelectedPaths(normalizeDriveSelection(paths));
    setSelectionSaved(false);
  };

  const handleSaveSelection = async () => {
    setSavingSelection(true);
    setSelectionSaved(false);
    setErrorKey(null);
    try {
      const paths = normalizeDriveSelection(selectedPaths);
      await driveApi.setSelection(paths);
      setSelectedPaths(paths);
      setSavedPaths(paths);
      setSelectionSaved(true);
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setSavingSelection(false);
    }
  };

  const handleSetVaultSync = async (enabled: boolean) => {
    setSavingVaultSync(true);
    setErrorKey(null);
    try {
      const next = await driveApi.setVaultSync(enabled);
      setVaultSync(next);
      setLocalOnlyDismissed(!enabled);
      onVaultSyncChanged?.(next);
      if (enabled) {
        void refreshPreview();
      } else {
        setPreview(null);
      }
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setSavingVaultSync(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setErrorKey(null);
    setProgress(null);
    try {
      await driveApi.syncNow();
      await refreshStatus();
      await refreshConflicts();
      await refreshPreview();
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setSyncing(false);
    }
  };

  const handlePull = async () => {
    setSyncing(true);
    setErrorKey(null);
    setProgress(null);
    try {
      await driveApi.pullNow();
      await refreshStatus();
      await refreshConflicts();
      await refreshPreview();
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setSyncing(false);
    }
  };

  const handlePush = async () => {
    setSyncing(true);
    setErrorKey(null);
    setProgress(null);
    try {
      await driveApi.pushNow();
      await refreshStatus();
      await refreshConflicts();
      await refreshPreview();
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setSyncing(false);
    }
  };

  const handleDownloadFile = async (path: string) => {
    setDownloadingPath(path);
    setErrorKey(null);
    try {
      await driveApi.downloadFile(path);
      await refreshStatus();
      await refreshConflicts();
      await refreshPreview();
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
    } finally {
      setDownloadingPath(null);
    }
  };

  const handleImportVault = async (vault: DriveRemoteVault, localPath: string) => {
    setErrorKey(null);
    try {
      const imported = await driveApi.importVault(vault.id, vault.name, localPath);
      onVaultImported?.(imported);
      await refreshRemoteVaults();
    } catch (cause) {
      setErrorKey(driveErrorKey(cause));
      throw cause;
    }
  };

  const handleResolveConflict = async (
    path: string,
    resolution: DriveConflictResolution,
  ) => {
    setResolving({ path, resolution });
    setConflictsError(null);
    try {
      await driveApi.resolveConflict(path, resolution);
      setConflicts((current) => current.filter((conflict) => conflict.path !== path));
      await refreshConflicts();
    } catch (cause) {
      setConflictsError(driveErrorKey(cause));
    } finally {
      setResolving(null);
    }
  };

  const header = (
    <header className={styles.topbar}>
      <span className={styles.topbarIcon} aria-hidden="true">
        <Cloud />
      </span>
      <div className={styles.topbarHeading}>
        <h1>{t("drive.title")}</h1>
        <p>{t("drive.subtitle")}</p>
      </div>
      <div className={styles.topbarActions}>
        <IconButton
          label={t("drive.refresh")}
          icon={
            <RefreshCw
              className={loading ? styles.spinning : undefined}
              aria-hidden="true"
            />
          }
          onClick={() => {
            void loadAll();
          }}
          disabled={loading}
        />
      </div>
    </header>
  );

  if (!isTauri) {
    return (
      <main className={styles.workspace}>
        {header}
        <div className={styles.scroll}>
          <div className={styles.content}>
            <section className={styles.stateCard}>
              <span className={styles.stateIcon} aria-hidden="true">
                <CloudOff />
              </span>
              <h2>{t("drive.unavailableTitle")}</h2>
              <p>{t("drive.unavailableBody")}</p>
            </section>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.workspace}>
      {header}
      <div className={styles.scroll} aria-busy={loading || undefined}>
        <div className={styles.content}>
          {online ? null : (
            <div className={styles.offlineBanner} role="status">
              <WifiOff aria-hidden="true" />
              <span>{t("drive.offlineBanner")}</span>
            </div>
          )}

          {errorKey ? (
            <div className={styles.banner} role="alert">
              <AlertTriangle aria-hidden="true" />
              <span>{t(`errors.${errorKey}`)}</span>
              <div className={styles.bannerActions}>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void loadAll();
                  }}
                >
                  {t("common.retry")}
                </Button>
                <IconButton
                  label={t("common.close")}
                  icon={<X aria-hidden="true" />}
                  size="sm"
                  onClick={() => setErrorKey(null)}
                />
              </div>
            </div>
          ) : null}

          {loading && !status && !settings ? (
            <section className={styles.stateCard} role="status">
              <LoaderCircle className={styles.spinning} aria-hidden="true" />
              <span>{t("drive.loading")}</span>
            </section>
          ) : (
            <div className={styles.grid}>
              <DriveConnectionCard
                className={styles.wide}
                status={status}
                clientConfigured={settings?.clientConfigured ?? false}
                customClient={settings?.customClient ?? false}
                connecting={connecting}
                disconnecting={disconnecting}
                savingClientId={savingClientId}
                offline={!online}
                onConnect={() => {
                  void handleConnect();
                }}
                onDisconnect={() => {
                  void handleDisconnect();
                }}
                onSaveCustomClient={(clientId, clientSecret) => {
                  void handleSaveCustomClient(clientId, clientSecret);
                }}
                onClearCustomClient={() => {
                  void handleClearCustomClient();
                }}
              />

              <DriveStorageCard status={status} locale={locale} />

              <DriveSelectionCard
                selectedPaths={selectedPaths}
                savedPaths={savedPaths}
                saving={savingSelection}
                saved={selectionSaved}
                onChange={handleSelectionChange}
                onSave={() => {
                  void handleSaveSelection();
                }}
              />

              {status?.connected && vaultSync && !vaultSync.enabled && !localOnlyDismissed ? (
                <DriveCard
                  className={styles.wide}
                  icon={<Cloud aria-hidden="true" />}
                  title={t("drive.vaultSync.promptTitle", {
                    vault: vaultSync.vaultName,
                  })}
                  description={t("drive.vaultSync.promptBody", {
                    path: vaultSync.vaultPath,
                    remote: vaultSync.remoteFolderPath,
                  })}
                  action={
                    <div className={styles.bannerActions}>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={savingVaultSync}
                        onClick={() => setLocalOnlyDismissed(true)}
                      >
                        {t("drive.vaultSync.keepLocal")}
                      </Button>
                      <Button
                        size="sm"
                        loading={savingVaultSync}
                        onClick={() => {
                          void handleSetVaultSync(true);
                        }}
                      >
                        {t("drive.vaultSync.confirm")}
                      </Button>
                    </div>
                  }
                >
                  {null}
                </DriveCard>
              ) : null}

              <DriveSyncCard
                className={styles.wide}
                status={status}
                vaultSync={vaultSync}
                savingVaultSync={savingVaultSync}
                progress={progress}
                activity={activity}
                preview={preview}
                checking={checking}
                downloadingPath={downloadingPath}
                syncing={syncing}
                offline={!online}
                locale={locale}
                onSync={() => {
                  void handleSync();
                }}
                onPull={() => {
                  void handlePull();
                }}
                onPush={() => {
                  void handlePush();
                }}
                onCheck={() => {
                  void refreshPreview();
                }}
                onDownloadFile={(path) => {
                  void handleDownloadFile(path);
                }}
                onToggleVaultSync={(enabled) => {
                  void handleSetVaultSync(enabled);
                }}
              />

              <DriveRemoteVaultsCard
                className={styles.wide}
                connected={Boolean(status?.connected)}
                remoteVaults={remoteVaults}
                loading={remoteVaultsLoading}
                offline={!online}
                onRefresh={() => {
                  void refreshRemoteVaults();
                }}
                onImport={handleImportVault}
              />

              <DriveConflictsCard
                className={styles.wide}
                conflicts={conflicts}
                loading={conflictsLoading}
                refreshing={conflictsLoading}
                resolving={resolving}
                errorKey={conflictsError}
                offline={!online}
                onRefresh={() => {
                  void refreshConflicts();
                }}
                onResolve={(path, resolution) => {
                  void handleResolveConflict(path, resolution);
                }}
              />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

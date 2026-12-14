import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CloudDownload, FolderOpen, RefreshCw } from "lucide-react";
import type { DriveRemoteVault } from "@/features/drive/api/drive";
import { driveApi } from "@/features/drive/api/drive";
import { DriveCard } from "@/features/drive/components/DriveCard";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { pickFolder } from "@/shared/lib/tauri";
import styles from "@/features/drive/components/DriveCards.module.css";

export interface DriveRemoteVaultsCardProps {
  connected: boolean;
  remoteVaults: DriveRemoteVault[];
  loading: boolean;
  offline: boolean;
  onRefresh: () => void;
  onImport: (vault: DriveRemoteVault, localPath: string) => Promise<void>;
  className?: string;
}

function joinPath(base: string, child: string): string {
  const cleanBase = base.replace(/[\\/]+$/, "");
  const sep = cleanBase.includes("\\") ? "\\" : "/";
  const baseName = cleanBase.split(/[\\/]/).filter(Boolean).at(-1) ?? "";
  if (baseName.toLowerCase() === child.toLowerCase()) {
    return cleanBase;
  }
  return `${cleanBase}${sep}${child}`;
}

export function DriveRemoteVaultsCard({
  connected,
  remoteVaults,
  loading,
  offline,
  onRefresh,
  onImport,
  className,
}: DriveRemoteVaultsCardProps) {
  const { t } = useTranslation();
  const [importTarget, setImportTarget] = useState<DriveRemoteVault | null>(null);
  const [defaultPath, setDefaultPath] = useState("");
  const [chosenPath, setChosenPath] = useState("");
  const [importing, setImporting] = useState(false);

  const openImportDialog = async (vault: DriveRemoteVault) => {
    setImportTarget(vault);
    setImporting(false);
    try {
      const nextDefault = await driveApi.defaultImportPath(vault.name);
      setDefaultPath(nextDefault);
      setChosenPath(nextDefault);
    } catch {
      setDefaultPath("");
      setChosenPath("");
    }
  };

  const handleChooseFolder = async () => {
    if (!importTarget) {
      return;
    }
    const picked = await pickFolder(defaultPath || undefined);
    if (picked) {
      setChosenPath(joinPath(picked, importTarget.name));
    }
  };

  const handleConfirmImport = async () => {
    if (!importTarget || !chosenPath.trim()) {
      return;
    }
    setImporting(true);
    try {
      await onImport(importTarget, chosenPath.trim());
      setImportTarget(null);
    } finally {
      setImporting(false);
    }
  };

  if (!connected) {
    return null;
  }

  return (
    <>
      <DriveCard
        className={className}
        icon={<CloudDownload aria-hidden="true" />}
        title={t("drive.remoteVaults.title")}
        description={t("drive.remoteVaults.description")}
        action={
          <Button
            size="sm"
            variant="ghost"
            icon={
              <RefreshCw
                className={loading ? styles.spinning : undefined}
                aria-hidden="true"
              />
            }
            disabled={loading || offline}
            onClick={onRefresh}
          >
            {t("drive.remoteVaults.refresh")}
          </Button>
        }
      >
        {remoteVaults.length === 0 ? (
          <p className={styles.muted}>
            {loading ? t("drive.remoteVaults.loading") : t("drive.remoteVaults.empty")}
          </p>
        ) : (
          <ul className={styles.remoteVaultList} aria-label={t("drive.remoteVaults.title")}>
            {remoteVaults.map((vault) => (
              <li key={vault.id} className={styles.remoteVaultRow}>
                <div className={styles.remoteVaultMeta}>
                  <span className={styles.remoteVaultName}>{vault.name}</span>
                  <span className={styles.remoteVaultPath}>{vault.remoteFolderPath}</span>
                </div>
                {vault.linkedVaultId ? (
                  <span className={`${styles.badge} ${styles.badgeConnected}`}>
                    {t("drive.remoteVaults.linked")}
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<CloudDownload aria-hidden="true" />}
                    disabled={offline}
                    onClick={() => {
                      void openImportDialog(vault);
                    }}
                  >
                    {t("drive.remoteVaults.bringHere")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </DriveCard>

      <Dialog
        open={importTarget !== null}
        onOpenChange={(next) => {
          if (!next && !importing) {
            setImportTarget(null);
          }
        }}
        title={t("drive.remoteVaults.importTitle", {
          name: importTarget?.name ?? "",
        })}
        description={t("drive.remoteVaults.importDescription")}
        footer={
          <>
            <Button
              variant="ghost"
              disabled={importing}
              onClick={() => setImportTarget(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              loading={importing}
              disabled={!chosenPath.trim() || offline}
              onClick={() => {
                void handleConfirmImport();
              }}
            >
              {t("drive.remoteVaults.importConfirm")}
            </Button>
          </>
        }
      >
        <div className={styles.importOptions}>
          <div className={styles.importPathBox}>
            <span>{chosenPath || t("common.loading")}</span>
          </div>
          <div className={styles.formActions}>
            {defaultPath && chosenPath !== defaultPath ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={importing}
                onClick={() => setChosenPath(defaultPath)}
              >
                {t("drive.remoteVaults.useDefaultLocation")}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              icon={<FolderOpen aria-hidden="true" />}
              disabled={importing}
              onClick={() => {
                void handleChooseFolder();
              }}
            >
              {t("drive.remoteVaults.chooseFolder")}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

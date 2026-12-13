import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  GitMerge,
  RefreshCw,
  UploadCloud,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import type {
  DriveDoneSummary,
  DriveProgress,
  DriveStatus,
  DriveVaultSync,
} from "@/features/drive/drive";
import { DriveCard } from "@/features/drive/DriveCard";
import styles from "@/features/drive/DriveCards.module.css";

export interface DriveSyncCardProps {
  status: DriveStatus | null;
  vaultSync?: DriveVaultSync | null;
  savingVaultSync?: boolean;
  progress: DriveProgress | null;
  activity: DriveDoneSummary | null;
  syncing: boolean;
  offline: boolean;
  locale: string;
  onSync: () => void;
  onToggleVaultSync?: (enabled: boolean) => void;
  className?: string;
}

const PHASE_KEYS: Record<string, string> = {
  scan: "scanning",
  scanning: "scanning",
  compare: "comparing",
  comparing: "comparing",
  upload: "uploading",
  uploading: "uploading",
  download: "downloading",
  downloading: "downloading",
  delete: "deleting",
  deleting: "deleting",
  finish: "finalizing",
  finalizing: "finalizing",
  done: "finalizing",
};

function Stat({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className={styles.stat}>
      <span className={styles.statIcon} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.statValue}>{value}</span>
      <span className={styles.statLabel}>{label}</span>
    </div>
  );
}

export function DriveSyncCard({
  status,
  vaultSync,
  savingVaultSync = false,
  progress,
  activity,
  syncing,
  offline,
  locale,
  onSync,
  onToggleVaultSync,
  className,
}: DriveSyncCardProps) {
  const { t } = useTranslation();
  const busy = syncing || Boolean(status?.syncing);
  const connected = Boolean(status?.connected);
  const vaultEnabled = vaultSync ? vaultSync.enabled : true;
  const done = progress?.done ?? 0;
  const total = progress?.total ?? 0;
  const percent =
    total > 0 ? Math.min(100, Math.max(0, Math.round((done / total) * 100))) : null;
  const phaseKey = progress
    ? (PHASE_KEYS[progress.phase.trim().toLowerCase()] ?? "working")
    : "working";
  const formatter = new Intl.NumberFormat(locale);
  const summary = activity ?? {
    uploaded: 0,
    downloaded: 0,
    conflicts: 0,
    errors: 0,
  };

  return (
    <DriveCard
      className={className}
      icon={<UploadCloud aria-hidden="true" />}
      title={t("drive.sync.title")}
      description={t("drive.sync.description")}
      action={
        <div className={styles.formActions}>
          {connected && vaultSync && vaultSync.enabled && onToggleVaultSync ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || savingVaultSync}
              onClick={() => onToggleVaultSync(false)}
            >
              {t("drive.vaultSync.disable")}
            </Button>
          ) : null}
          <Button
            size="sm"
            icon={<RefreshCw aria-hidden="true" />}
            loading={busy}
            disabled={!connected || !vaultEnabled || busy || offline}
            onClick={onSync}
          >
            {busy ? t("drive.sync.syncing") : t("drive.sync.now")}
          </Button>
        </div>
      }
    >
      {!connected ? (
        <p className={styles.hint}>{t("drive.sync.connectFirst")}</p>
      ) : vaultSync && !vaultSync.enabled ? (
        <p className={styles.hint}>
          {t("drive.sync.enableVaultFirst", {
            remote: vaultSync.remoteFolderPath,
          })}
        </p>
      ) : vaultSync ? (
        <p className={styles.hint}>
          {t("drive.vaultSync.destination", {
            remote: vaultSync.remoteFolderPath,
          })}
        </p>
      ) : null}

      {busy || progress ? (
        <div className={styles.progressBlock}>
          <div className={styles.progressMeta}>
            <span>{t(`drive.phases.${phaseKey}`)}</span>
            {percent !== null ? (
              <span>{t("drive.sync.percent", { percent })}</span>
            ) : null}
          </div>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-label={t("drive.sync.title")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
          >
            <div
              className={styles.progressFill}
              data-indeterminate={percent === null || undefined}
              style={percent !== null ? { width: `${percent}%` } : undefined}
            />
          </div>
          {progress && progress.path ? (
            <span className={styles.progressPath} title={progress.path}>
              {progress.path}
            </span>
          ) : null}
          {total > 0 ? (
            <span className={styles.progressCount}>
              {t("drive.sync.progress", {
                done: formatter.format(done),
                total: formatter.format(total),
              })}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className={styles.activity}>
        <span className={styles.sectionLabel}>{t("drive.sync.activity")}</span>
        <div className={styles.stats}>
          <Stat
            icon={<ArrowUp />}
            label={t("drive.sync.uploaded")}
            value={formatter.format(summary.uploaded)}
          />
          <Stat
            icon={<ArrowDown />}
            label={t("drive.sync.downloaded")}
            value={formatter.format(summary.downloaded)}
          />
          <Stat
            icon={<GitMerge />}
            label={t("drive.sync.conflicts")}
            value={formatter.format(summary.conflicts)}
          />
          <Stat
            icon={<AlertTriangle />}
            label={t("drive.sync.errors")}
            value={formatter.format(summary.errors)}
          />
        </div>
        {activity ? null : (
          <span className={styles.muted}>{t("drive.sync.noActivity")}</span>
        )}
      </div>
    </DriveCard>
  );
}

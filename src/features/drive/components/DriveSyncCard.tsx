import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  GitMerge,
  RefreshCw,
  Search,
  UploadCloud,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import type {
  DriveDoneSummary,
  DriveProgress,
  DriveStatus,
  DriveSyncPreview,
  DriveVaultSync,
} from "@/features/drive/api/drive";
import { DriveCard } from "@/features/drive/components/DriveCard";
import styles from "@/features/drive/components/DriveCards.module.css";

export interface DriveSyncCardProps {
  status: DriveStatus | null;
  vaultSync?: DriveVaultSync | null;
  savingVaultSync?: boolean;
  progress: DriveProgress | null;
  activity: DriveDoneSummary | null;
  preview?: DriveSyncPreview | null;
  checking?: boolean;
  downloadingPath?: string | null;
  syncing: boolean;
  offline: boolean;
  locale: string;
  onSync: () => void;
  onPull?: () => void;
  onPush?: () => void;
  onCheck?: () => void;
  onDownloadFile?: (path: string) => void;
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
  preview,
  checking = false,
  downloadingPath = null,
  syncing,
  offline,
  locale,
  onSync,
  onPull,
  onPush,
  onCheck,
  onDownloadFile,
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
          {onCheck ? (
            <Button
              size="sm"
              variant="ghost"
              icon={<Search aria-hidden="true" />}
              loading={checking}
              disabled={!connected || !vaultEnabled || busy || offline}
              onClick={onCheck}
            >
              {t("drive.sync.check")}
            </Button>
          ) : null}
          {onPull ? (
            <Button
              size="sm"
              variant="secondary"
              icon={<ArrowDown aria-hidden="true" />}
              disabled={!connected || !vaultEnabled || busy || offline}
              onClick={onPull}
            >
              {preview && preview.incoming > 0
                ? `${t("drive.sync.pull")} (${formatter.format(preview.incoming)})`
                : t("drive.sync.pull")}
            </Button>
          ) : null}
          {onPush ? (
            <Button
              size="sm"
              variant="secondary"
              icon={<ArrowUp aria-hidden="true" />}
              disabled={!connected || !vaultEnabled || busy || offline}
              onClick={onPush}
            >
              {preview && preview.outgoing > 0
                ? `${t("drive.sync.push")} (${formatter.format(preview.outgoing)})`
                : t("drive.sync.push")}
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

      <p className={styles.hint}>{t("drive.sync.safeConflictNote")}</p>

      {connected && vaultEnabled && preview ? (
        <div className={styles.previewBlock}>
          <div className={styles.previewHeader}>
            <span className={styles.sectionLabel}>{t("drive.sync.pendingTitle")}</span>
            <span className={styles.previewSummary}>
              <span>
                {preview.incoming}↓ {preview.outgoing}↑
              </span>
              {preview.conflicts > 0 ? (
                <span>
                  · {t("drive.sync.pendingConflicts", { count: preview.conflicts })}
                </span>
              ) : null}
            </span>
          </div>
          {preview.items.length === 0 ? (
            <span className={styles.muted}>
              <CheckCircle2
                aria-hidden="true"
                style={{ width: 14, height: 14, verticalAlign: "-2px", marginRight: 6 }}
              />
              {t("drive.sync.upToDate")}
            </span>
          ) : (
            <ul className={styles.previewList} aria-label={t("drive.sync.pendingTitle")}>
              {preview.items.map((item) => {
                const canDownload =
                  Boolean(onDownloadFile) &&
                  (item.direction === "download" || item.direction === "conflict");
                return (
                  <li key={`${item.direction}:${item.path}`} className={styles.previewItem}>
                    {item.direction === "upload" || item.direction === "delete_remote" ? (
                      <ArrowUp aria-hidden="true" />
                    ) : item.direction === "conflict" ? (
                      <GitMerge aria-hidden="true" />
                    ) : (
                      <ArrowDown aria-hidden="true" />
                    )}
                    <span className={styles.previewPath} title={item.path}>
                      {item.path}
                    </span>
                    <span className={styles.hint}>
                      {t(`drive.sync.directions.${item.direction}`)}
                    </span>
                    {canDownload ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Download aria-hidden="true" />}
                        loading={downloadingPath === item.path}
                        disabled={busy || offline || Boolean(downloadingPath)}
                        onClick={() => onDownloadFile?.(item.path)}
                      >
                        {t("drive.sync.downloadOne")}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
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

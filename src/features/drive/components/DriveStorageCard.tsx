import { useTranslation } from "react-i18next";
import { Clock, HardDrive } from "lucide-react";
import {
  formatDriveBytes,
  formatDriveDate,
  parseDriveBytes,
  type DriveStatus,
} from "@/features/drive/api/drive";
import { DriveCard } from "@/features/drive/components/DriveCard";
import styles from "@/features/drive/components/DriveCards.module.css";

export interface DriveStorageCardProps {
  status: DriveStatus | null;
  locale: string;
  className?: string;
}

export function DriveStorageCard({ status, locale, className }: DriveStorageCardProps) {
  const { t } = useTranslation();
  const used = formatDriveBytes(status?.quotaUsed, locale);
  const total = formatDriveBytes(status?.quotaTotal, locale);
  const usedBytes = parseDriveBytes(status?.quotaUsed);
  const totalBytes = parseDriveBytes(status?.quotaTotal);
  const percent =
    usedBytes !== null && totalBytes !== null && totalBytes > 0
      ? Math.min(100, Math.max(0, (usedBytes / totalBytes) * 100))
      : null;
  const lastSync = formatDriveDate(status?.lastSyncAt, locale);

  return (
    <DriveCard
      className={className}
      icon={<HardDrive aria-hidden="true" />}
      title={t("drive.storage.title")}
      description={t("drive.storage.description")}
    >
      {status?.connected === false ? (
        <p className={styles.muted}>{t("drive.storage.disconnected")}</p>
      ) : null}

      <div className={styles.quota}>
        <div className={styles.quotaLegend}>
          <span className={styles.quotaUsed}>
            {used && total
              ? t("drive.storage.usedOf", { used, total })
              : t("drive.storage.unknown")}
          </span>
          {percent !== null ? (
            <span className={styles.quotaPercent}>
              {t("drive.storage.percent", { percent: Math.round(percent) })}
            </span>
          ) : null}
        </div>
        <div
          className={styles.quotaTrack}
          role="progressbar"
          aria-label={t("drive.storage.title")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent !== null ? Math.round(percent) : undefined}
        >
          <div
            className={styles.quotaFill}
            style={percent !== null ? { width: `${percent}%` } : undefined}
          />
        </div>
      </div>

      <div className={styles.detailRow}>
        <Clock aria-hidden="true" />
        <span>{t("drive.storage.lastSync")}</span>
        <strong>{lastSync ?? t("drive.storage.never")}</strong>
      </div>
    </DriveCard>
  );
}

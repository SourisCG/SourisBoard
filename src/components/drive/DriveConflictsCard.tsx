import { useTranslation } from "react-i18next";
import { AlertTriangle, GitCompare, LoaderCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/Button";
import { IconButton } from "@/components/IconButton";
import type { DriveConflict, DriveConflictResolution } from "@/lib/drive";
import { DriveCard } from "./DriveCard";
import styles from "./DriveCards.module.css";

export interface DriveConflictResolver {
  path: string;
  resolution: DriveConflictResolution;
}

export interface DriveConflictsCardProps {
  conflicts: DriveConflict[];
  loading: boolean;
  refreshing: boolean;
  resolving: DriveConflictResolver | null;
  errorKey: string | null;
  offline: boolean;
  onRefresh: () => void;
  onResolve: (path: string, resolution: DriveConflictResolution) => void;
  className?: string;
}

const REASON_KEYS: Record<string, string> = {
  both_created_different: "bothCreatedDifferent",
  bothCreatedDifferent: "bothCreatedDifferent",
  both_modified: "bothModified",
  bothModified: "bothModified",
  remote_deleted_local_modified: "remoteDeletedLocalModified",
  remoteDeletedLocalModified: "remoteDeletedLocalModified",
};

export function DriveConflictsCard({
  conflicts,
  loading,
  refreshing,
  resolving,
  errorKey,
  offline,
  onRefresh,
  onResolve,
  className,
}: DriveConflictsCardProps) {
  const { t } = useTranslation();
  const busy = resolving !== null;

  const reasonLabel = (reason: string): string => {
    const key = REASON_KEYS[reason];
    if (key) {
      return t(`drive.reasons.${key}`);
    }
    return reason.trim().length > 0 ? reason : t("drive.conflicts.reasonUnknown");
  };

  return (
    <DriveCard
      className={className}
      icon={<GitCompare aria-hidden="true" />}
      title={t("drive.conflicts.title")}
      description={t("drive.conflicts.description")}
      action={
        <IconButton
          label={t("drive.conflicts.refresh")}
          icon={
            <RefreshCw
              className={refreshing ? styles.spinning : undefined}
              aria-hidden="true"
            />
          }
          size="sm"
          disabled={refreshing || busy}
          onClick={onRefresh}
        />
      }
    >
      {errorKey ? (
        <div className={styles.inlineError} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{t(`errors.${errorKey}`)}</span>
          <Button size="sm" variant="secondary" onClick={onRefresh}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}

      {loading && conflicts.length === 0 ? (
        <div className={styles.emptyState} role="status">
          <LoaderCircle className={styles.spinning} aria-hidden="true" />
          <span>{t("drive.conflicts.loading")}</span>
        </div>
      ) : null}

      {!loading && !errorKey && conflicts.length === 0 ? (
        <div className={styles.emptyState}>
          <GitCompare aria-hidden="true" />
          <span>{t("drive.conflicts.empty")}</span>
        </div>
      ) : null}

      {conflicts.length > 0 ? (
        <ul className={styles.conflictList}>
          {conflicts.map((conflict) => {
            const pathBusy = resolving?.path === conflict.path;
            return (
              <li
                key={`${conflict.path}:${conflict.conflictPath}`}
                className={styles.conflictItem}
              >
                <div className={styles.conflictMeta}>
                  <span className={styles.conflictPath} title={conflict.path}>
                    {conflict.path}
                  </span>
                  <span className={styles.conflictReason}>
                    {reasonLabel(conflict.reason)}
                  </span>
                </div>
                {conflict.conflictPath ? (
                  <span className={styles.conflictCopy}>
                    <span className={styles.fieldLabel}>
                      {t("drive.conflicts.copy")}
                    </span>
                    <code title={conflict.conflictPath}>{conflict.conflictPath}</code>
                  </span>
                ) : null}
                <div className={styles.conflictActions}>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={pathBusy && resolving?.resolution === "keepLocal"}
                    disabled={offline || busy}
                    onClick={() => onResolve(conflict.path, "keepLocal")}
                  >
                    {t("drive.conflicts.keepLocal")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={pathBusy && resolving?.resolution === "keepRemote"}
                    disabled={offline || busy}
                    onClick={() => onResolve(conflict.path, "keepRemote")}
                  >
                    {t("drive.conflicts.keepRemote")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={pathBusy && resolving?.resolution === "keepBoth"}
                    disabled={offline || busy}
                    onClick={() => onResolve(conflict.path, "keepBoth")}
                  >
                    {t("drive.conflicts.keepBoth")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </DriveCard>
  );
}

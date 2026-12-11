import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, LoaderCircle } from "lucide-react";
import { cx } from "@/shared/lib/cx";
import styles from "@/shared/documents/DocumentSaveStatus.module.css";

export type DocumentSaveStatus =
  "idle" | "saving" | "saved" | "unsaved" | "error" | "conflict";

export interface DocumentSaveStatusProps {
  status: DocumentSaveStatus;
  errorKey: string | null;
  onReload: () => void;
  onOverwrite: () => void;
}

export function DocumentSaveIndicator({
  status,
  errorKey,
  onReload,
  onOverwrite,
}: DocumentSaveStatusProps) {
  const { t } = useTranslation();

  if (status === "idle") {
    return null;
  }

  if (status === "error" || status === "conflict") {
    const conflict = status === "conflict";
    return (
      <div
        className={cx(styles.status, styles.problem)}
        role="alert"
        title={t(`errors.${errorKey ?? "generic"}`)}
      >
        <AlertTriangle aria-hidden="true" />
        <span className={styles.label}>
          {t(conflict ? "documents.statusConflict" : "documents.statusError")}
        </span>
        <span className={styles.detail}>{t(`errors.${errorKey ?? "generic"}`)}</span>
        {conflict ? (
          <span className={styles.conflictActions}>
            <button type="button" className={styles.linkButton} onClick={onReload}>
              {t("documents.conflictReload")}
            </button>
            <button type="button" className={styles.linkButton} onClick={onOverwrite}>
              {t("documents.conflictOverwrite")}
            </button>
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className={styles.status} role="status" aria-live="polite">
      {status === "saving" ? (
        <LoaderCircle className={styles.spinner} aria-hidden="true" />
      ) : status === "saved" ? (
        <Check aria-hidden="true" />
      ) : (
        <span className={styles.dot} aria-hidden="true" />
      )}
      <span>
        {status === "saving"
          ? t("documents.statusSaving")
          : status === "saved"
            ? t("documents.statusSaved")
            : t("documents.statusUnsaved")}
      </span>
    </div>
  );
}

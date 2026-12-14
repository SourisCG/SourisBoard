import { useId } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, LoaderCircle, PenTool } from "lucide-react";
import type { FileSummary } from "@/shared/documents/documents";
import { drawingTitleFromPath } from "@/features/notes/markdown/drawingReferences";
import { cx } from "@/shared/lib/cx";
import { Button } from "@/shared/ui/Button";
import styles from "@/features/notes/components/NoteDrawingReferences.module.css";

export interface NoteDrawingReferencesProps {
  references: string[];
  drawings: FileSummary[];
  loading: boolean;
  errorKey: string | null;
  onEdit: (path: string) => void;
  onRetry: () => void;
}

export function NoteDrawingReferences({
  references,
  drawings,
  loading,
  errorKey,
  onEdit,
  onRetry,
}: NoteDrawingReferencesProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const byPath = new Map(drawings.map((drawing) => [drawing.path, drawing]));

  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <header className={styles.header}>
        <div>
          <h3 id={headingId} className={styles.heading}>
            {t("notes.drawingsInNote")}
          </h3>
          <p className={styles.hint}>{t("notes.drawingsInNoteHint")}</p>
        </div>
        {loading ? (
          <LoaderCircle
            className={styles.spinner}
            role="status"
            aria-label={t("notes.drawingPickerLoading")}
          />
        ) : null}
      </header>

      {errorKey ? (
        <div className={styles.error} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{t(`errors.${errorKey}`)}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}

      <ul className={styles.grid}>
        {references.map((reference) => {
          const drawing = byPath.get(reference);
          const missing = !drawing && !loading && !errorKey;
          const title = drawing?.title || drawingTitleFromPath(reference);

          return (
            <li
              key={reference}
              className={cx(styles.card, missing && styles.cardMissing)}
            >
              <div className={styles.cardHeader}>
                <span className={styles.icon}>
                  <PenTool aria-hidden="true" />
                </span>
                <div className={styles.cardText}>
                  <span className={styles.cardTitle}>{title}</span>
                  <span className={styles.cardPath} title={reference}>
                    {reference}
                  </span>
                </div>
              </div>
              <div className={styles.cardFooter}>
                {missing ? (
                  <span className={styles.missing} title={t("notes.missingDrawingHint")}>
                    {t("notes.missingDrawing")}
                  </span>
                ) : (
                  <span />
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onEdit(reference)}
                  disabled={loading || missing}
                  aria-label={t("notes.editDrawingNamed", { title })}
                >
                  {t("notes.editDrawing")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

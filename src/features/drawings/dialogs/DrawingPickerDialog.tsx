import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  LoaderCircle,
  PenTool,
  RefreshCw,
} from "lucide-react";
import {
  documentErrorKey,
  type FileSummary,
} from "@/shared/documents/documents";
import { drawingTitleFromPath } from "@/features/notes/markdown/drawingReferences";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import styles from "@/features/drawings/dialogs/DrawingPickerDialog.module.css";

export interface DrawingPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  drawings: FileSummary[];
  loading: boolean;
  errorKey: string | null;
  onRetry: () => void;
  onInsert: (path: string) => Promise<void>;
  onCreate: () => Promise<void>;
}

export function DrawingPickerDialog({
  open,
  onOpenChange,
  drawings,
  loading,
  errorKey,
  onRetry,
  onInsert,
  onCreate,
}: DrawingPickerDialogProps) {
  const { t } = useTranslation();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionErrorKey, setActionErrorKey] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setBusyKey(null);
      setActionErrorKey(null);
    }
  }, [open]);

  const handleInsert = async (path: string) => {
    setBusyKey(path);
    setActionErrorKey(null);
    try {
      await onInsert(path);
      onOpenChange(false);
    } catch (cause) {
      setActionErrorKey(documentErrorKey(cause));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreate = async () => {
    setBusyKey("create");
    setActionErrorKey(null);
    try {
      await onCreate();
      onOpenChange(false);
    } catch (cause) {
      setActionErrorKey(documentErrorKey(cause));
    } finally {
      setBusyKey(null);
    }
  };

  const busy = busyKey !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("notes.drawingPickerTitle")}
      description={t("notes.drawingPickerDescription")}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {t("common.cancel")}
          </Button>
          <Button
            icon={<PenTool aria-hidden="true" />}
            onClick={() => {
              void handleCreate();
            }}
            loading={busyKey === "create"}
            disabled={busy && busyKey !== "create"}
          >
            {t("notes.drawingPickerCreate")}
          </Button>
        </>
      }
    >
      {actionErrorKey ? (
        <p className={styles.error} role="alert">
          {t(`errors.${actionErrorKey}`)}
        </p>
      ) : null}

      {errorKey ? (
        <div className={styles.error} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{t(`errors.${errorKey}`)}</span>
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw aria-hidden="true" />}
            onClick={onRetry}
            disabled={busy}
          >
            {t("common.retry")}
          </Button>
        </div>
      ) : null}

      {loading && drawings.length === 0 ? (
        <div className={styles.state} role="status">
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
          <span>{t("notes.drawingPickerLoading")}</span>
        </div>
      ) : null}

      {!loading && !errorKey && drawings.length === 0 ? (
        <p className={styles.empty}>{t("notes.drawingPickerEmpty")}</p>
      ) : null}

      {drawings.length > 0 ? (
        <ul className={styles.list} aria-label={t("drawings.listLabel")}>
          {drawings.map((drawing) => {
            const title = drawing.title || drawingTitleFromPath(drawing.path);
            const itemBusy = busyKey === drawing.path;
            return (
              <li key={drawing.path}>
                <button
                  type="button"
                  className={styles.item}
                  onClick={() => {
                    void handleInsert(drawing.path);
                  }}
                  disabled={busy}
                  aria-busy={itemBusy || undefined}
                >
                  <span className={styles.icon}>
                    {itemBusy ? (
                      <LoaderCircle className={styles.spinner} aria-hidden="true" />
                    ) : (
                      <PenTool aria-hidden="true" />
                    )}
                  </span>
                  <span className={styles.itemText}>
                    <span className={styles.itemTitle}>{title}</span>
                    <span className={styles.itemPath} title={drawing.path}>
                      {drawing.path}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Dialog>
  );
}

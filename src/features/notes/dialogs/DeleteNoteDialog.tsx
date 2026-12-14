import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { noteErrorKey } from "@/features/notes/api/notes";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import styles from "@/features/notes/dialogs/NoteDialogs.module.css";

export interface DeleteNoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  noteTitle: string;
  unsavedChanges?: boolean;
  conflict?: boolean;
  onConfirm: () => Promise<void>;
}

export function DeleteNoteDialog({
  open,
  onOpenChange,
  noteTitle,
  unsavedChanges = false,
  conflict = false,
  onConfirm,
}: DeleteNoteDialogProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setErrorKey(null);
      setBusy(false);
    }
  }, [open]);

  const handleConfirm = async () => {
    setBusy(true);
    setErrorKey(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (cause) {
      setErrorKey(noteErrorKey(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("notes.deleteTitle")}
      description={t("notes.deleteDescription", {
        title: noteTitle || t("notes.untitled"),
      })}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" onClick={handleConfirm} loading={busy}>
            {t("notes.deleteConfirm")}
          </Button>
        </>
      }
    >
      {conflict ? (
        <p className={styles.warning} role="status">
          {t("notes.deleteConflictWarning")}
        </p>
      ) : unsavedChanges ? (
        <p className={styles.warning} role="status">
          {t("notes.deletePendingWarning")}
        </p>
      ) : null}
      {errorKey ? (
        <p className={styles.error} role="alert">
          {t(`errors.${errorKey}`)}
        </p>
      ) : null}
    </Dialog>
  );
}

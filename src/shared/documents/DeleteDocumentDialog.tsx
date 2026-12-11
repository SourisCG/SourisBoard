import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { documentErrorKey } from "@/shared/documents/documents";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import styles from "@/shared/documents/DocumentDialogs.module.css";

export interface DeleteDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  unsavedChanges?: boolean;
  conflict?: boolean;
  onConfirm: () => Promise<void>;
}

export function DeleteDocumentDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  unsavedChanges = false,
  conflict = false,
  onConfirm,
}: DeleteDocumentDialogProps) {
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
      setErrorKey(documentErrorKey(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" onClick={handleConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {conflict ? (
        <p className={styles.warning} role="status">
          {t("documents.deleteConflictWarning")}
        </p>
      ) : unsavedChanges ? (
        <p className={styles.warning} role="status">
          {t("documents.deletePendingWarning")}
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

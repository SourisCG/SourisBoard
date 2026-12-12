import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { documentErrorKey } from "@/shared/documents/documents";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { Input } from "@/shared/ui/Input";
import styles from "@/shared/documents/DocumentDialogs.module.css";

export interface RenameDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  fieldLabel: string;
  placeholder: string;
  requiredMessage: string;
  submitLabel: string;
  initialValue: string;
  onRename: (newTitle: string) => Promise<void>;
}

export function RenameDocumentDialog({
  open,
  onOpenChange,
  title,
  description,
  fieldLabel,
  placeholder,
  requiredMessage,
  submitLabel,
  initialValue,
  onRename,
}: RenameDocumentDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const [name, setName] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(initialValue);
      setErrorKey(null);
      setBusy(false);
    }
  }, [initialValue, open]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorKey("titleRequired");
      return;
    }

    setBusy(true);
    setErrorKey(null);
    try {
      await onRename(trimmed);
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
          <Button type="submit" form={formId} loading={busy}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} onSubmit={handleSubmit}>
        <Input
          label={fieldLabel}
          placeholder={placeholder}
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoFocus
          disabled={busy}
        />
        {errorKey ? (
          <p className={styles.error} role="alert">
            {errorKey === "titleRequired" ? requiredMessage : t(`errors.${errorKey}`)}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

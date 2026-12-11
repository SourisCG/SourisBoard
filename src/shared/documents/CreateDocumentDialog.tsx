import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { documentErrorKey } from "@/shared/documents/documents";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { Input } from "@/shared/ui/Input";
import styles from "@/shared/documents/DocumentDialogs.module.css";

export interface CreateDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  fieldLabel: string;
  placeholder: string;
  hint?: string;
  requiredMessage: string;
  submitLabel: string;
  onCreate: (title: string) => Promise<void>;
}

export function CreateDocumentDialog({
  open,
  onOpenChange,
  title,
  description,
  fieldLabel,
  placeholder,
  hint,
  requiredMessage,
  submitLabel,
  onCreate,
}: CreateDocumentDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName("");
      setErrorKey(null);
      setBusy(false);
    }
  }, [open]);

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
      await onCreate(trimmed);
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
          hint={hint}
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

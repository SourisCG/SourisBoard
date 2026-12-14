import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { noteErrorKey } from "@/features/notes/api/notes";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { Input } from "@/shared/ui/Input";
import styles from "@/features/notes/dialogs/NoteDialogs.module.css";

export interface CreateNoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (title: string, folder: string | null) => Promise<void>;
  initialFolder?: string;
}

interface DialogError {
  scope: "notes" | "errors";
  key: string;
}

export function CreateNoteDialog({
  open,
  onOpenChange,
  onCreate,
  initialFolder = "",
}: CreateNoteDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DialogError | null>(null);

  useEffect(() => {
    if (open) {
      setTitle("");
      setFolder(initialFolder);
      setError(null);
      setBusy(false);
    }
  }, [open, initialFolder]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError({ scope: "notes", key: "titleRequired" });
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const trimmedFolder = folder.trim();
      await onCreate(trimmedTitle, trimmedFolder.length > 0 ? trimmedFolder : null);
      onOpenChange(false);
    } catch (cause) {
      setError({ scope: "errors", key: noteErrorKey(cause) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("notes.createTitle")}
      description={t("notes.createDescription")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            {t("notes.createAction")}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} onSubmit={handleSubmit}>
        <Input
          label={t("notes.titleLabel")}
          placeholder={t("notes.titlePlaceholder")}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          autoFocus
          disabled={busy}
        />
        <Input
          label={t("notes.folderLabel")}
          placeholder={t("notes.folderPlaceholder")}
          hint={t("notes.folderHint")}
          value={folder}
          onChange={(event) => setFolder(event.target.value)}
          disabled={busy}
        />
        {error ? (
          <p className={styles.error} role="alert">
            {t(`${error.scope}.${error.key}`)}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

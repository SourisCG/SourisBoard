import { useEffect, useId, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { parseVideoEmbedUrl, saveVaultAsset } from "@/features/notes/api/assets";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { Input } from "@/shared/ui/Input";
import styles from "@/features/notes/dialogs/InsertMediaDialog.module.css";

export type InsertMediaMode = "image" | "video";

export interface InsertMediaDialogProps {
  open: boolean;
  mode: InsertMediaMode;
  onOpenChange: (open: boolean) => void;
  onInsert: (snippet: string) => void;
}

export function InsertMediaDialog({
  open,
  mode,
  onOpenChange,
  onInsert,
}: InsertMediaDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const fileId = useId();
  const [url, setUrl] = useState("");
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUrl("");
      setCaption("");
      setBusy(false);
      setError(null);
    }
  }, [open, mode]);

  const insertResolved = (targetUrl: string) => {
    const cleanCaption = caption.trim();
    if (mode === "image") {
      onInsert(`![${cleanCaption}](${targetUrl})\n`);
    } else {
      const embed = parseVideoEmbedUrl(targetUrl);
      if (!embed) {
        setError(t("notes.mediaInvalidUrl"));
        return;
      }
      if (embed.kind === "native") {
        onInsert(`\n<video src="${targetUrl}" controls></video>\n`);
      } else {
        const capLine = cleanCaption ? `\ncaption: ${cleanCaption}` : "";
        onInsert(`\n\`\`\`video\n${targetUrl}${capLine}\n\`\`\`\n`);
      }
    }
    onOpenChange(false);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const assetPath = await saveVaultAsset(file);
      insertResolved(assetPath);
    } catch {
      setError(t("notes.mediaUploadError"));
    } finally {
      setBusy(false);
      event.target.value = "";
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) {
      setError(t("notes.mediaUrlRequired"));
      return;
    }
    insertResolved(trimmed);
  };

  const isImage = mode === "image";

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={isImage ? t("notes.insertImageTitle") : t("notes.insertVideoTitle")}
      description={
        isImage
          ? t("notes.insertImageDescription")
          : t("notes.insertVideoDescription")
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            {t("notes.insertAction")}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} onSubmit={handleSubmit}>
        <div className={styles.uploadBox}>
          <label htmlFor={fileId} className={styles.uploadLabel}>
            {isImage
              ? t("notes.mediaUploadImageLabel")
              : t("notes.mediaUploadVideoLabel")}
          </label>
          <input
            id={fileId}
            type="file"
            accept={isImage ? "image/*" : "video/*"}
            className={styles.fileInput}
            onChange={(event) => {
              void handleFileChange(event);
            }}
            disabled={busy}
          />
        </div>
        <span className={styles.dividerLabel}>{t("notes.mediaOrUrl")}</span>
        <Input
          label={t("notes.mediaUrlLabel")}
          placeholder={
            isImage ? "https://example.com/photo.png" : "https://youtu.be/..."
          }
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          disabled={busy}
          autoFocus
        />
        <Input
          label={t("notes.mediaCaptionLabel")}
          placeholder={t("notes.mediaCaptionPlaceholder")}
          value={caption}
          onChange={(event) => setCaption(event.target.value)}
          disabled={busy}
        />
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

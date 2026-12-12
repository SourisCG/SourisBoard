import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { Copy, ExternalLink, Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "@/features/notes/NoteContextMenu.module.css";

export interface NoteContextMenuProps {
  path: string;
  title: string;
  children: ReactNode;
  onOpen: () => void;
  onRename?: () => void;
  onDelete?: () => void;
}

async function copyToClipboard(value: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall back to the legacy path below.
    }
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    return copied;
  } catch {
    return false;
  }
}

export function NoteContextMenu({
  path,
  title,
  children,
  onOpen,
  onRename,
  onDelete,
}: NoteContextMenuProps) {
  const { t } = useTranslation();
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed" | null>(null);
  const clearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
      }
    };
  }, []);

  const copyPath = () => {
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
    }
    void copyToClipboard(path).then((copied) => {
      setCopyStatus(copied ? "copied" : "failed");
      clearTimerRef.current = window.setTimeout(() => {
        setCopyStatus(null);
        clearTimerRef.current = null;
      }, 2400);
    });
  };

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={styles.menu}
          collisionPadding={8}
          aria-label={t("notes.contextMenuLabel", { title })}
        >
          <ContextMenu.Item className={styles.item} onSelect={onOpen}>
            <ExternalLink aria-hidden="true" />
            <span>{t("notes.contextOpen")}</span>
          </ContextMenu.Item>
          {onRename ? (
            <ContextMenu.Item className={styles.item} onSelect={onRename}>
              <Pencil aria-hidden="true" />
              <span>{t("notes.renameAction")}</span>
              <span className={styles.shortcut} aria-hidden="true">
                F2
              </span>
            </ContextMenu.Item>
          ) : null}
          <ContextMenu.Item
            className={styles.item}
            onSelect={copyPath}
            aria-label={t("notes.contextCopyPathNamed", { title })}
          >
            <Copy aria-hidden="true" />
            <span>{t("notes.contextCopyPath")}</span>
          </ContextMenu.Item>
          {onDelete ? (
            <>
              <ContextMenu.Separator className={styles.separator} />
              <ContextMenu.Item
                className={`${styles.item} ${styles.danger}`}
                onSelect={onDelete}
              >
                <Trash2 aria-hidden="true" />
                <span>{t("notes.contextDelete")}</span>
              </ContextMenu.Item>
            </>
          ) : null}
        </ContextMenu.Content>
      </ContextMenu.Portal>
      <span className="srOnly" role="status" aria-live="polite">
        {copyStatus === "copied"
          ? t("notes.contextPathCopied")
          : copyStatus === "failed"
            ? t("notes.contextPathCopyFailed")
            : ""}
      </span>
    </ContextMenu.Root>
  );
}

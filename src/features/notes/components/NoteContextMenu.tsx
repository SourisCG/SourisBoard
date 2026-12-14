import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import {
  ChevronRight,
  Clipboard,
  Copy,
  CornerUpLeft,
  ExternalLink,
  Folder,
  Pencil,
  Scissors,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "@/features/notes/components/NoteContextMenu.module.css";

export interface NoteContextMenuProps {
  path: string;
  title: string;
  children: ReactNode;
  onOpen: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  onCopyFile?: () => void;
  onCutFile?: () => void;
  onPasteFile?: () => void;
  canPasteFile?: boolean;
  isNested?: boolean;
  folders?: string[];
  onMoveToRoot?: () => void;
  onMoveToFolder?: (folder: string) => void;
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
  onCopyFile,
  onCutFile,
  onPasteFile,
  canPasteFile = false,
  isNested = false,
  folders = [],
  onMoveToRoot,
  onMoveToFolder,
}: NoteContextMenuProps) {
  const { t } = useTranslation();
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed" | null>(null);
  const clearTimerRef = useRef<number | null>(null);
  const currentFolder = path.split("/").slice(0, -1).join("/");
  const destinationFolders = folders.filter((folder) => folder !== currentFolder);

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
          {onCopyFile ? (
            <ContextMenu.Item className={styles.item} onSelect={onCopyFile}>
              <Copy aria-hidden="true" />
              <span>{t("documents.contextCopy")}</span>
              <span className={styles.shortcut} aria-hidden="true">
                Ctrl+C
              </span>
            </ContextMenu.Item>
          ) : null}
          {onCutFile ? (
            <ContextMenu.Item className={styles.item} onSelect={onCutFile}>
              <Scissors aria-hidden="true" />
              <span>{t("documents.contextCut")}</span>
              <span className={styles.shortcut} aria-hidden="true">
                Ctrl+X
              </span>
            </ContextMenu.Item>
          ) : null}
          {canPasteFile && onPasteFile ? (
            <ContextMenu.Item className={styles.item} onSelect={onPasteFile}>
              <Clipboard aria-hidden="true" />
              <span>{t("documents.contextPaste")}</span>
              <span className={styles.shortcut} aria-hidden="true">
                Ctrl+V
              </span>
            </ContextMenu.Item>
          ) : null}
          {isNested && onMoveToRoot ? (
            <ContextMenu.Item className={styles.item} onSelect={onMoveToRoot}>
              <CornerUpLeft aria-hidden="true" />
              <span>{t("notes.moveToRoot")}</span>
            </ContextMenu.Item>
          ) : null}
          {onMoveToFolder && destinationFolders.length > 0 ? (
            <ContextMenu.Sub>
              <ContextMenu.SubTrigger className={styles.item}>
                <Folder aria-hidden="true" />
                <span>{t("notes.moveToFolder")}</span>
                <ChevronRight className={styles.subChevron} aria-hidden="true" />
              </ContextMenu.SubTrigger>
              <ContextMenu.Portal>
                <ContextMenu.SubContent className={styles.menu} collisionPadding={8}>
                  {destinationFolders.map((folder) => {
                    const label = folder.startsWith("notes/")
                      ? folder.slice("notes/".length)
                      : folder;
                    return (
                      <ContextMenu.Item
                        key={folder}
                        className={styles.item}
                        onSelect={() => onMoveToFolder(folder)}
                      >
                        <Folder aria-hidden="true" />
                        <span>{label}</span>
                      </ContextMenu.Item>
                    );
                  })}
                </ContextMenu.SubContent>
              </ContextMenu.Portal>
            </ContextMenu.Sub>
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
                <span className={styles.shortcut} aria-hidden="true">
                  Del
                </span>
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

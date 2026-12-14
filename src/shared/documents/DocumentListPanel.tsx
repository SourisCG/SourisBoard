import { useCallback, useMemo, useState } from "react";
import type { DragEvent, FormEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Copy,
  CornerUpLeft,
  ExternalLink,
  Folder,
  FolderPlus,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  Scissors,
  Trash2,
} from "lucide-react";
import {
  hasOpenDialog,
  isEditableElement,
  type FileSummary,
} from "@/shared/documents/documents";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { IconButton } from "@/shared/ui/IconButton";
import { Input } from "@/shared/ui/Input";
import { cx } from "@/shared/lib/cx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import styles from "@/shared/documents/DocumentListPanel.module.css";

interface DocumentFolderNode {
  name: string;
  diskPath: string;
  items: FileSummary[];
  children: DocumentFolderNode[];
}

interface MutableFolderNode {
  name: string;
  diskPath: string;
  items: FileSummary[];
  children: Map<string, MutableFolderNode>;
}

function buildDocumentTree(
  items: FileSummary[],
  folderPaths: string[] = [],
  rootDir?: string,
): { rootItems: FileSummary[]; folders: DocumentFolderNode[] } {
  const rootItems: FileSummary[] = [];
  const rootChildren = new Map<string, MutableFolderNode>();

  const ensureFolderPath = (segments: string[], fullSegments: string[]) => {
    let siblings = rootChildren;
    let target: MutableFolderNode | null = null;
    for (let depth = 0; depth < segments.length; depth += 1) {
      const name = segments[depth]!;
      const diskPath = fullSegments.slice(0, depth + (fullSegments.length - segments.length) + 1).join("/");
      let node = siblings.get(name);
      if (!node) {
        node = {
          name,
          diskPath,
          items: [],
          children: new Map(),
        };
        siblings.set(name, node);
      } else if (!node.diskPath) {
        node.diskPath = diskPath;
      }
      target = node;
      siblings = node.children;
    }
    return target;
  };

  for (const item of items) {
    const segments = item.path.split("/").filter(Boolean);
    const folderSegments = segments.slice(0, -1);
    const hasRootPrefix = rootDir
      ? folderSegments[0] === rootDir
      : folderSegments.length > 0;
    const relative = hasRootPrefix ? folderSegments.slice(1) : folderSegments;
    if (!rootDir || relative.length === 0) {
      rootItems.push(item);
      continue;
    }
    const target = ensureFolderPath(relative, folderSegments);
    target?.items.push(item);
  }

  for (const folderPath of folderPaths) {
    const segments = folderPath.split("/").filter(Boolean);
    const hasRootPrefix = rootDir ? segments[0] === rootDir : false;
    const relative = hasRootPrefix ? segments.slice(1) : segments;
    if (relative.length === 0) {
      continue;
    }
    ensureFolderPath(relative, segments);
  }

  const convert = (map: Map<string, MutableFolderNode>): DocumentFolderNode[] =>
    Array.from(map.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((node) => ({
        name: node.name,
        diskPath: node.diskPath,
        items: node.items,
        children: convert(node.children),
      }));

  return { rootItems, folders: convert(rootChildren) };
}

function collectDocumentFolderPaths(nodes: DocumentFolderNode[]): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    result.push(node.diskPath);
    result.push(...collectDocumentFolderPaths(node.children));
  }
  return result.sort((left, right) => left.localeCompare(right));
}

export interface DocumentListPanelProps {
  title: string;
  countLabel: string;
  newLabel: string;
  listLabel: string;
  loadingLabel: string;
  emptyTitle: string;
  emptyBody: string;
  icon: ReactNode;
  items: FileSummary[];
  loading: boolean;
  errorKey: string | null;
  selectedPath: string | null;
  onSelect: (path: string, title: string) => void;
  onNew: () => void;
  onRename?: (item: FileSummary) => void;
  onDelete?: (item: FileSummary) => void;
  onDuplicateItem?: (item: FileSummary, destinationFolder?: string) => void;
  onRetry: () => void;
  open: boolean;
  rootDirectory?: "drawings" | "canvases";
  folders?: string[];
  onCreateFolder?: (folder: string) => void;
  onNewInFolder?: (folder: string) => void;
  onRenameFolder?: (oldFolder: string, newFolder: string) => void;
  onDeleteFolder?: (folder: string) => void;
  onMoveItem?: (path: string, destinationFolder: string) => void;
}

export function DocumentListPanel({
  title,
  countLabel,
  newLabel,
  listLabel,
  loadingLabel,
  emptyTitle,
  emptyBody,
  icon,
  items,
  loading,
  errorKey,
  selectedPath,
  onSelect,
  onNew,
  onRename,
  onDelete,
  onDuplicateItem,
  onRetry,
  open,
  rootDirectory,
  folders = [],
  onCreateFolder,
  onNewInFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveItem,
}: DocumentListPanelProps) {
  const { t } = useTranslation();
  const isMobile = useMediaQuery("(max-width: 900px)");
  const hiddenOnMobile = isMobile && !open;
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [rootDragOver, setRootDragOver] = useState(false);
  const [clipboard, setClipboard] = useState<{
    mode: "copy" | "cut";
    item: FileSummary;
  } | null>(null);

  const tree = useMemo(
    () => buildDocumentTree(items, folders, rootDirectory),
    [items, folders, rootDirectory],
  );
  const allFolderPaths = useMemo(
    () => collectDocumentFolderPaths(tree.folders),
    [tree.folders],
  );
  const hasContent = items.length > 0 || tree.folders.length > 0;

  const handleRootDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!onMoveItem || !rootDirectory) {
        return;
      }
      event.preventDefault();
      setRootDragOver(true);
    },
    [onMoveItem, rootDirectory],
  );

  const handleRootDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setRootDragOver(false);
    }
  }, []);

  const handleRootDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!onMoveItem || !rootDirectory) {
        return;
      }
      event.preventDefault();
      setRootDragOver(false);
      const draggedPath = event.dataTransfer.getData("text/plain");
      if (draggedPath) {
        onMoveItem(draggedPath, rootDirectory);
      }
    },
    [onMoveItem, rootDirectory],
  );

  const pasteInto = useCallback(
    (destinationFolder: string) => {
      if (!clipboard) {
        return;
      }
      if (clipboard.mode === "cut" && onMoveItem) {
        onMoveItem(clipboard.item.path, destinationFolder);
        setClipboard(null);
      } else if (clipboard.mode === "copy" && onDuplicateItem) {
        onDuplicateItem(clipboard.item, destinationFolder);
      }
    },
    [clipboard, onDuplicateItem, onMoveItem],
  );

  const canPaste = Boolean(
    clipboard &&
      ((clipboard.mode === "cut" && onMoveItem) ||
        (clipboard.mode === "copy" && onDuplicateItem)),
  );

  const renderItem = (item: FileSummary) => {
    const selected = item.path === selectedPath;
    const isCut = clipboard?.mode === "cut" && clipboard.item.path === item.path;
    const isNested =
      rootDirectory !== undefined &&
      item.path.split("/").filter(Boolean).length > 2;
    const currentFolder = item.path.split("/").slice(0, -1).join("/");
    const pasteDestination = currentFolder || rootDirectory || "";
    const destinationFolders = allFolderPaths.filter(
      (folder) => folder !== currentFolder,
    );
    const hasRowActions = Boolean(
      onRename || onDelete || onDuplicateItem || onMoveItem || canPaste,
    );
    const itemButton = (
      <button
        type="button"
        className={cx(
          styles.itemButton,
          selected && styles.selected,
          isCut && styles.cutItem,
        )}
        aria-current={selected ? "page" : undefined}
        draggable={Boolean(onMoveItem)}
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", item.path);
          event.dataTransfer.effectAllowed = "move";
        }}
        onClick={() => onSelect(item.path, item.title)}
        onKeyDown={(event) => {
          if (hasOpenDialog() || isEditableElement(event.target)) {
            return;
          }
          if (
            event.key === "F2" &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            onRename
          ) {
            event.preventDefault();
            event.stopPropagation();
            onRename(item);
            return;
          }
          if (
            event.key === "Delete" &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.shiftKey &&
            onDelete
          ) {
            event.preventDefault();
            event.stopPropagation();
            onDelete(item);
            return;
          }
          const modifier = event.ctrlKey || event.metaKey;
          if (!modifier || event.altKey || event.shiftKey) {
            return;
          }
          const lower = event.key.toLowerCase();
          if (lower === "c" && onDuplicateItem) {
            const selection = window.getSelection()?.toString();
            if (selection) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            setClipboard({ mode: "copy", item });
          } else if (lower === "x" && onMoveItem) {
            event.preventDefault();
            event.stopPropagation();
            setClipboard({ mode: "cut", item });
          } else if (lower === "v" && canPaste) {
            event.preventDefault();
            event.stopPropagation();
            pasteInto(pasteDestination);
          }
        }}
        title={item.path}
      >
        <span className={styles.itemIcon} aria-hidden="true">
          {icon}
        </span>
        <span className={styles.itemText}>
          <span className={styles.itemTitle}>{item.title}</span>
          <span className={styles.itemPath}>{item.path}</span>
        </span>
      </button>
    );

    return (
      <li key={item.path} className={styles.itemRow}>
        <ContextMenu.Root>
          <ContextMenu.Trigger asChild>{itemButton}</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content
              className={styles.menu}
              collisionPadding={8}
              aria-label={t("documents.contextMenuLabel", {
                title: item.title,
              })}
            >
              <ContextMenu.Item
                className={styles.menuItem}
                onSelect={() => onSelect(item.path, item.title)}
              >
                <ExternalLink aria-hidden="true" />
                <span>{t("documents.contextOpen")}</span>
              </ContextMenu.Item>
              {onRename ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => onRename(item)}
                >
                  <Pencil aria-hidden="true" />
                  <span>{t("documents.contextRename")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    F2
                  </span>
                </ContextMenu.Item>
              ) : null}
              {onDuplicateItem ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => setClipboard({ mode: "copy", item })}
                >
                  <Copy aria-hidden="true" />
                  <span>{t("documents.contextCopy")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    Ctrl+C
                  </span>
                </ContextMenu.Item>
              ) : null}
              {onMoveItem ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => setClipboard({ mode: "cut", item })}
                >
                  <Scissors aria-hidden="true" />
                  <span>{t("documents.contextCut")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    Ctrl+X
                  </span>
                </ContextMenu.Item>
              ) : null}
              {canPaste ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => pasteInto(pasteDestination)}
                >
                  <Clipboard aria-hidden="true" />
                  <span>{t("documents.contextPaste")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    Ctrl+V
                  </span>
                </ContextMenu.Item>
              ) : null}
              {onMoveItem && rootDirectory && isNested ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => onMoveItem(item.path, rootDirectory)}
                >
                  <CornerUpLeft aria-hidden="true" />
                  <span>{t("documents.folders.moveToRoot")}</span>
                </ContextMenu.Item>
              ) : null}
              {onMoveItem && destinationFolders.length > 0 ? (
                <ContextMenu.Sub>
                  <ContextMenu.SubTrigger className={styles.menuItem}>
                    <Folder aria-hidden="true" />
                    <span>{t("documents.folders.moveToFolder")}</span>
                    <ChevronRight className={styles.subChevron} aria-hidden="true" />
                  </ContextMenu.SubTrigger>
                  <ContextMenu.Portal>
                    <ContextMenu.SubContent className={styles.menu} collisionPadding={8}>
                      {destinationFolders.map((folder) => {
                        const prefix = rootDirectory ? `${rootDirectory}/` : "";
                        const label =
                          prefix && folder.startsWith(prefix)
                            ? folder.slice(prefix.length)
                            : folder;
                        return (
                          <ContextMenu.Item
                            key={folder}
                            className={styles.menuItem}
                            onSelect={() => onMoveItem(item.path, folder)}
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
              {onDelete ? (
                <>
                  <ContextMenu.Separator className={styles.menuSeparator} />
                  <ContextMenu.Item
                    className={cx(styles.menuItem, styles.menuDanger)}
                    onSelect={() => onDelete(item)}
                  >
                    <Trash2 aria-hidden="true" />
                    <span>{t("documents.contextDelete")}</span>
                    <span className={styles.shortcut} aria-hidden="true">
                      Del
                    </span>
                  </ContextMenu.Item>
                </>
              ) : null}
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
        {hasRowActions ? (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className={styles.actionsButton}
                aria-label={t("documents.rowActions")}
              >
                <MoreHorizontal aria-hidden="true" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className={styles.menu}
                collisionPadding={8}
                sideOffset={4}
                align="end"
              >
                {onRename ? (
                  <DropdownMenu.Item
                    className={styles.menuItem}
                    onSelect={() => onRename(item)}
                  >
                    <Pencil aria-hidden="true" />
                    <span>{t("documents.contextRename")}</span>
                    <span className={styles.shortcut} aria-hidden="true">
                      F2
                    </span>
                  </DropdownMenu.Item>
                ) : null}
                {onDuplicateItem ? (
                  <DropdownMenu.Item
                    className={styles.menuItem}
                    onSelect={() => setClipboard({ mode: "copy", item })}
                  >
                    <Copy aria-hidden="true" />
                    <span>{t("documents.contextCopy")}</span>
                    <span className={styles.shortcut} aria-hidden="true">
                      Ctrl+C
                    </span>
                  </DropdownMenu.Item>
                ) : null}
                {onMoveItem ? (
                  <DropdownMenu.Item
                    className={styles.menuItem}
                    onSelect={() => setClipboard({ mode: "cut", item })}
                  >
                    <Scissors aria-hidden="true" />
                    <span>{t("documents.contextCut")}</span>
                    <span className={styles.shortcut} aria-hidden="true">
                      Ctrl+X
                    </span>
                  </DropdownMenu.Item>
                ) : null}
                {canPaste ? (
                  <DropdownMenu.Item
                    className={styles.menuItem}
                    onSelect={() => pasteInto(pasteDestination)}
                  >
                    <Clipboard aria-hidden="true" />
                    <span>{t("documents.contextPaste")}</span>
                    <span className={styles.shortcut} aria-hidden="true">
                      Ctrl+V
                    </span>
                  </DropdownMenu.Item>
                ) : null}
                {onMoveItem && rootDirectory && isNested ? (
                  <DropdownMenu.Item
                    className={styles.menuItem}
                    onSelect={() => onMoveItem(item.path, rootDirectory)}
                  >
                    <CornerUpLeft aria-hidden="true" />
                    <span>{t("documents.folders.moveToRoot")}</span>
                  </DropdownMenu.Item>
                ) : null}
                {onDelete ? (
                  <>
                    <DropdownMenu.Separator className={styles.menuSeparator} />
                    <DropdownMenu.Item
                      className={cx(styles.menuItem, styles.menuDanger)}
                      onSelect={() => onDelete(item)}
                    >
                      <Trash2 aria-hidden="true" />
                      <span>{t("documents.contextDelete")}</span>
                      <span className={styles.shortcut} aria-hidden="true">
                        Del
                      </span>
                    </DropdownMenu.Item>
                  </>
                ) : null}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ) : null}
      </li>
    );
  };

  const bodyContent = (
    <div
      className={cx(styles.body, rootDragOver && styles.rootDragOver)}
      onDragOver={handleRootDragOver}
      onDragLeave={handleRootDragLeave}
      onDrop={handleRootDrop}
    >
      {loading ? (
        <div className={styles.feedback} role="status">
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
          <span>{loadingLabel}</span>
        </div>
      ) : errorKey ? (
        <div className={cx(styles.feedback, styles.error)} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{t(`errors.${errorKey}`)}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        </div>
      ) : !hasContent ? (
        <div className={styles.feedback}>
          {icon}
          <strong>{emptyTitle}</strong>
          <span>{emptyBody}</span>
        </div>
      ) : (
        <ul className={styles.list} aria-label={listLabel}>
          {tree.folders.map((folder) => (
            <DocumentFolderRow
              key={folder.diskPath}
              node={folder}
              renderItem={renderItem}
              onNewInFolder={onNewInFolder}
              onCreateSubfolder={
                onCreateFolder
                  ? (parentFolder, name) => onCreateFolder(`${parentFolder}/${name}`)
                  : undefined
              }
              onRenameFolder={onRenameFolder}
              onDeleteFolder={onDeleteFolder}
              onMoveItem={onMoveItem}
              canPaste={canPaste}
              onPasteInFolder={pasteInto}
              onFolderDragOver={() => setRootDragOver(false)}
            />
          ))}
          {tree.rootItems.map(renderItem)}
        </ul>
      )}
    </div>
  );

  return (
    <aside
      className={cx(styles.panel, open && styles.open)}
      aria-label={title}
      aria-hidden={hiddenOnMobile || undefined}
      {...(hiddenOnMobile ? { inert: "" } : {})}
    >
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h2 className={styles.title}>{title}</h2>
          <span className={styles.count}>{countLabel}</span>
        </div>
        <div className={styles.headerActions}>
          {onCreateFolder ? (
            <IconButton
              label={t("documents.folders.newFolder")}
              icon={<FolderPlus aria-hidden="true" />}
              size="sm"
              onClick={() => setCreateFolderOpen(true)}
            />
          ) : null}
          <IconButton
            label={newLabel}
            icon={<Plus aria-hidden="true" />}
            size="sm"
            onClick={onNew}
          />
        </div>
      </div>

      {!loading && !errorKey ? (
        <ContextMenu.Root>
          <ContextMenu.Trigger asChild>{bodyContent}</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content className={styles.menu} collisionPadding={8}>
              <ContextMenu.Item className={styles.menuItem} onSelect={onNew}>
                <Plus aria-hidden="true" />
                <span>{newLabel}</span>
              </ContextMenu.Item>
              {onCreateFolder ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => setCreateFolderOpen(true)}
                >
                  <FolderPlus aria-hidden="true" />
                  <span>{t("documents.folders.newFolder")}</span>
                </ContextMenu.Item>
              ) : null}
              {canPaste ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => pasteInto(rootDirectory ?? "")}
                >
                  <Clipboard aria-hidden="true" />
                  <span>{t("documents.contextPaste")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    Ctrl+V
                  </span>
                </ContextMenu.Item>
              ) : null}
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      ) : (
        bodyContent
      )}

      {onCreateFolder ? (
        <FolderNameDialog
          open={createFolderOpen}
          onOpenChange={setCreateFolderOpen}
          title={t("documents.folders.createTitle")}
          label={t("documents.folders.nameLabel")}
          placeholder={t("documents.folders.namePlaceholder")}
          confirmLabel={t("documents.folders.createAction")}
          initialValue=""
          onSubmit={(name) => {
            onCreateFolder(name);
            setCreateFolderOpen(false);
          }}
        />
      ) : null}
    </aside>
  );
}

function DocumentFolderRow({
  node,
  renderItem,
  onNewInFolder,
  onCreateSubfolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveItem,
  canPaste,
  onPasteInFolder,
  onFolderDragOver,
}: {
  node: DocumentFolderNode;
  renderItem: (item: FileSummary) => ReactNode;
  onNewInFolder?: (folder: string) => void;
  onCreateSubfolder?: (parentFolder: string, name: string) => void;
  onRenameFolder?: (oldFolder: string, newFolder: string) => void;
  onDeleteFolder?: (folder: string) => void;
  onMoveItem?: (path: string, destinationFolder: string) => void;
  canPaste?: boolean;
  onPasteInFolder?: (folder: string) => void;
  onFolderDragOver?: () => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [subfolderOpen, setSubfolderOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
    const draggedPath = event.dataTransfer.getData("text/plain");
    if (draggedPath) {
      onMoveItem?.(draggedPath, node.diskPath);
    }
  };

  const folderRow = (
    <div
      className={cx(styles.folderRow, dragOver && styles.folderDragOver)}
      onDragOver={(event) => {
        if (!onMoveItem) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        onFolderDragOver?.();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <button
        type="button"
        className={styles.folderButton}
        aria-label={node.name}
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        onKeyDown={(event) => {
          if (hasOpenDialog() || isEditableElement(event.target)) {
            return;
          }
          if (
            event.key === "F2" &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            onRenameFolder
          ) {
            event.preventDefault();
            event.stopPropagation();
            setRenameOpen(true);
          } else if (
            event.key === "Delete" &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.shiftKey &&
            onDeleteFolder
          ) {
            event.preventDefault();
            event.stopPropagation();
            onDeleteFolder(node.diskPath);
          } else if (
            (event.ctrlKey || event.metaKey) &&
            !event.altKey &&
            !event.shiftKey &&
            event.key.toLowerCase() === "v" &&
            canPaste &&
            onPasteInFolder
          ) {
            event.preventDefault();
            event.stopPropagation();
            onPasteInFolder(node.diskPath);
          }
        }}
      >
        {expanded ? (
          <ChevronDown aria-hidden="true" />
        ) : (
          <ChevronRight aria-hidden="true" />
        )}
        <Folder aria-hidden="true" />
        <span className={styles.folderName}>{node.name}</span>
        <span className={styles.folderCount}>{node.items.length}</span>
      </button>
    </div>
  );

  return (
    <li className={styles.folderItem}>
      {onNewInFolder ||
      onCreateSubfolder ||
      onRenameFolder ||
      onDeleteFolder ||
      onMoveItem ||
      onPasteInFolder ? (
        <ContextMenu.Root>
          <ContextMenu.Trigger asChild>{folderRow}</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content className={styles.menu} collisionPadding={8}>
              {onNewInFolder ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => onNewInFolder(node.diskPath)}
                >
                  <Plus aria-hidden="true" />
                  <span>{t("documents.folders.newHere")}</span>
                </ContextMenu.Item>
              ) : null}
              {onCreateSubfolder ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => setSubfolderOpen(true)}
                >
                  <FolderPlus aria-hidden="true" />
                  <span>{t("notes.newSubfolder")}</span>
                </ContextMenu.Item>
              ) : null}
              {onRenameFolder ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => setRenameOpen(true)}
                >
                  <Pencil aria-hidden="true" />
                  <span>{t("notes.renameFolder")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    F2
                  </span>
                </ContextMenu.Item>
              ) : null}
              {canPaste && onPasteInFolder ? (
                <ContextMenu.Item
                  className={styles.menuItem}
                  onSelect={() => onPasteInFolder(node.diskPath)}
                >
                  <Clipboard aria-hidden="true" />
                  <span>{t("documents.contextPaste")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    Ctrl+V
                  </span>
                </ContextMenu.Item>
              ) : null}
              {onDeleteFolder ? (
                <>
                  <ContextMenu.Separator className={styles.menuSeparator} />
                  <ContextMenu.Item
                    className={cx(styles.menuItem, styles.menuDanger)}
                    onSelect={() => onDeleteFolder(node.diskPath)}
                  >
                    <Trash2 aria-hidden="true" />
                    <span>{t("notes.deleteFolder")}</span>
                    <span className={styles.shortcut} aria-hidden="true">
                      Del
                    </span>
                  </ContextMenu.Item>
                </>
              ) : null}
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      ) : (
        folderRow
      )}

      {expanded ? (
        <ul className={styles.folderList}>
          {node.children.map((child) => (
            <DocumentFolderRow
              key={child.diskPath}
              node={child}
              renderItem={renderItem}
              onNewInFolder={onNewInFolder}
              onCreateSubfolder={onCreateSubfolder}
              onRenameFolder={onRenameFolder}
              onDeleteFolder={onDeleteFolder}
              onMoveItem={onMoveItem}
              canPaste={canPaste}
              onPasteInFolder={onPasteInFolder}
              onFolderDragOver={onFolderDragOver}
            />
          ))}
          {node.items.map(renderItem)}
        </ul>
      ) : null}

      {onCreateSubfolder ? (
        <FolderNameDialog
          open={subfolderOpen}
          onOpenChange={setSubfolderOpen}
          title={t("notes.newSubfolder")}
          label={t("documents.folders.nameLabel")}
          placeholder={t("documents.folders.namePlaceholder")}
          confirmLabel={t("documents.folders.createAction")}
          initialValue=""
          onSubmit={(name) => {
            onCreateSubfolder(node.diskPath, name);
            setSubfolderOpen(false);
            setExpanded(true);
          }}
        />
      ) : null}

      {onRenameFolder ? (
        <FolderNameDialog
          open={renameOpen}
          onOpenChange={setRenameOpen}
          title={t("notes.renameFolder")}
          label={t("documents.folders.nameLabel")}
          placeholder={t("documents.folders.namePlaceholder")}
          confirmLabel={t("documents.renameAction")}
          initialValue={node.name}
          onSubmit={(nextName) => {
            const parent = node.diskPath.split("/").slice(0, -1).join("/");
            const nextFolder = parent ? `${parent}/${nextName}` : nextName;
            onRenameFolder(node.diskPath, nextFolder);
            setRenameOpen(false);
          }}
        />
      ) : null}
    </li>
  );
}

function FolderNameDialog({
  open,
  onOpenChange,
  title,
  label,
  placeholder,
  confirmLabel,
  initialValue,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  label: string;
  placeholder: string;
  confirmLabel: string;
  initialValue: string;
  onSubmit: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initialValue);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = value.trim().replace(/^\/+|\/+$/g, "");
    if (!trimmed) {
      return;
    }
    onSubmit(trimmed);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setValue(initialValue);
        }
        onOpenChange(next);
      }}
      title={title}
    >
      <form className={styles.dialogForm} onSubmit={handleSubmit}>
        <Input
          label={label}
          placeholder={placeholder}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoFocus
        />
        <div className={styles.dialogActions}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={!value.trim()}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

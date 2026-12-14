import { useCallback, useEffect, useId, useMemo, useState } from "react";
import type { DragEvent, RefObject } from "react";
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
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Scissors,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import type { NoteSummary, SearchHit } from "@/features/notes/api/notes";
import {
  canHandleRenameShortcut,
  hasOpenDialog,
  isEditableElement,
} from "@/shared/documents/documents";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { IconButton } from "@/shared/ui/IconButton";
import { Input } from "@/shared/ui/Input";
import { NoteContextMenu } from "@/features/notes/components/NoteContextMenu";
import { SnippetText } from "@/shared/ui/SnippetText";
import { cx } from "@/shared/lib/cx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import styles from "@/features/notes/components/NoteListPanel.module.css";

export type NoteSortMode = "recent" | "alpha";

export interface NoteListPanelProps {
  notes: NoteSummary[];
  loading: boolean;
  errorKey: string | null;
  selectedPath: string | null;
  query: string;
  onQueryChange: (value: string) => void;
  searchResults: SearchHit[] | null;
  searchLoading: boolean;
  searchErrorKey: string | null;
  onSelectNote: (path: string, title: string) => void;
  onNewNote: () => void;
  onRetry: () => void;
  onClearSearch: () => void;
  searchInputRef: RefObject<HTMLInputElement>;
  open: boolean;
  onDeleteNote?: (path: string, title: string) => void;
  sortMode?: NoteSortMode;
  onSortChange?: (mode: NoteSortMode) => void;
  favoritePaths?: string[];
  onToggleFavorite?: (path: string, favorite: boolean) => void;
  onCreateFolder?: (folder: string | null) => void;
  onRenameNote?: (oldPath: string, newPath: string) => void;
  onMoveNote?: (path: string, destinationFolder: string) => void;
  onDuplicateNote?: (path: string, title: string, destinationFolder?: string) => void;
  folders?: string[];
  onNewNoteInFolder?: (folder: string) => void;
  onCreateNoteInFolder?: (folder: string) => void;
  onRenameFolder?: (oldFolder: string, newFolder: string) => void;
  onDeleteFolder?: (folder: string) => void;
  active?: boolean;
}

interface FolderNode {
  name: string;
  diskPath: string;
  notes: NoteSummary[];
  children: FolderNode[];
}

function compareNotes(mode: NoteSortMode) {
  return (left: NoteSummary, right: NoteSummary): number => {
    if (mode === "alpha") {
      return left.title.localeCompare(right.title) || left.path.localeCompare(right.path);
    }
    return right.mtime - left.mtime || left.title.localeCompare(right.title);
  };
}

interface MutableFolder {
  name: string;
  diskPath: string;
  notes: NoteSummary[];
  children: Map<string, MutableFolder>;
}

function buildTree(
  notes: NoteSummary[],
  folderPaths: string[] = [],
): {
  rootNotes: NoteSummary[];
  folders: FolderNode[];
} {
  const rootNotes: NoteSummary[] = [];
  const rootChildren = new Map<string, MutableFolder>();

  for (const note of notes) {
    const segments = note.path.split("/").filter(Boolean);
    const folderSegments = segments.slice(0, -1);
    const underNotesRoot = folderSegments[0] === "notes";
    const relative = underNotesRoot ? folderSegments.slice(1) : folderSegments;
    if (relative.length === 0) {
      rootNotes.push(note);
      continue;
    }
    const diskOffset = underNotesRoot ? 1 : 0;

    let siblings = rootChildren;
    for (let depth = 0; depth < relative.length; depth += 1) {
      const name = relative[depth] as string;
      const diskSegments = folderSegments.slice(0, depth + 1 + diskOffset);
      let folder = siblings.get(name);
      if (!folder) {
        folder = {
          name,
          diskPath: diskSegments.join("/"),
          notes: [],
          children: new Map(),
        };
        siblings.set(name, folder);
      } else if (!folder.diskPath) {
        folder.diskPath = diskSegments.join("/");
      }
      if (depth === relative.length - 1) {
        folder.notes.push(note);
      } else {
        siblings = folder.children;
      }
    }
  }

  // Ensure every folder reported by the backend exists in the tree, even when
  // it is empty or only contains nested sub-folders.
  for (const folderPath of folderPaths) {
    const segments = folderPath.split("/").filter(Boolean);
    if (segments.length === 0) {
      continue;
    }
    const underNotesRoot = segments[0] === "notes";
    const relative = underNotesRoot ? segments.slice(1) : segments;
    if (relative.length === 0) {
      continue;
    }
    const diskOffset = underNotesRoot ? 1 : 0;

    let siblings = rootChildren;
    for (let depth = 0; depth < relative.length; depth += 1) {
      const name = relative[depth] as string;
      const diskSegments = segments.slice(0, depth + 1 + diskOffset);
      let folder = siblings.get(name);
      if (!folder) {
        folder = {
          name,
          diskPath: diskSegments.join("/"),
          notes: [],
          children: new Map(),
        };
        siblings.set(name, folder);
      } else if (!folder.diskPath) {
        folder.diskPath = diskSegments.join("/");
      }
      siblings = folder.children;
    }
  }

  const convert = (children: Map<string, MutableFolder>): FolderNode[] =>
    Array.from(children.values())
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((folder) => ({
        name: folder.name,
        diskPath: folder.diskPath,
        notes: folder.notes,
        children: convert(folder.children),
      }));

  return { rootNotes, folders: convert(rootChildren) };
}

function collectFolderPaths(nodes: FolderNode[]): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    result.push(node.diskPath);
    result.push(...collectFolderPaths(node.children));
  }
  return result.sort((left, right) => left.localeCompare(right));
}

function isNoteNested(path: string): boolean {
  const segments = path.split("/").filter(Boolean);
  const folderSegments = segments.slice(0, -1);
  const relative = folderSegments[0] === "notes" ? folderSegments.slice(1) : folderSegments;
  return relative.length > 0;
}

export function NoteListPanel({
  notes,
  loading,
  errorKey,
  selectedPath,
  query,
  onQueryChange,
  searchResults,
  searchLoading,
  searchErrorKey,
  onSelectNote,
  onNewNote,
  onRetry,
  onClearSearch,
  searchInputRef,
  open,
  onDeleteNote,
  sortMode = "recent",
  onSortChange,
  favoritePaths = [],
  onToggleFavorite,
  onCreateFolder,
  onRenameNote,
  onMoveNote,
  onDuplicateNote,
  folders = [],
  onNewNoteInFolder,
  onCreateNoteInFolder,
  onRenameFolder,
  onDeleteFolder,
  active = true,
}: NoteListPanelProps) {
  const { t } = useTranslation();
  const newNoteInFolder = onNewNoteInFolder ?? onCreateNoteInFolder;
  const trimmedQuery = query.trim();
  const searching = trimmedQuery.length >= 2;
  const isMobile = useMediaQuery("(max-width: 900px)");
  const hiddenOnMobile = isMobile && !open;
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [selectedRenamePath, setSelectedRenamePath] = useState<string | null>(null);
  const [rootDragOver, setRootDragOver] = useState(false);
  const [clipboard, setClipboard] = useState<{
    mode: "copy" | "cut";
    path: string;
    title: string;
  } | null>(null);
  const favoriteSet = useMemo(() => new Set(favoritePaths), [favoritePaths]);
  const showRowControls = selectedPath === null;

  const pasteInto = useCallback(
    (destinationFolder: string) => {
      if (!clipboard) {
        return;
      }
      if (clipboard.mode === "cut" && onMoveNote) {
        onMoveNote(clipboard.path, destinationFolder);
        setClipboard(null);
      } else if (clipboard.mode === "copy" && onDuplicateNote) {
        onDuplicateNote(clipboard.path, clipboard.title, destinationFolder);
      }
    },
    [clipboard, onDuplicateNote, onMoveNote],
  );

  const canPaste = Boolean(
    clipboard &&
      ((clipboard.mode === "cut" && onMoveNote) ||
        (clipboard.mode === "copy" && onDuplicateNote)),
  );

  useEffect(() => {
    if (!active || !onRenameNote || !selectedPath) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!canHandleRenameShortcut(event)) {
        return;
      }
      event.preventDefault();
      setSelectedRenamePath(selectedPath);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, onRenameNote, selectedPath]);

  const tree = useMemo(() => {
    const { rootNotes, folders: treeFolders } = buildTree(notes, folders);
    return {
      rootNotes: [...rootNotes].sort(compareNotes(sortMode)),
      folders: treeFolders,
    };
  }, [notes, sortMode, folders]);
  const allFolderPaths = useMemo(
    () => collectFolderPaths(tree.folders),
    [tree.folders],
  );
  const hasTreeContent = notes.length > 0 || tree.folders.length > 0;

  const createFolder = useCallback(
    (folder: string) => {
      onCreateFolder?.(folder);
      setCreateFolderOpen(false);
    },
    [onCreateFolder],
  );

  const renderNote = (note: NoteSummary) => (
    <NoteRow
      key={note.path}
      path={note.path}
      title={note.title}
      selected={note.path === selectedPath}
      favorite={favoriteSet.has(note.path)}
      onSelectNote={onSelectNote}
      onDeleteNote={onDeleteNote}
      onToggleFavorite={onToggleFavorite}
      onRenameNote={onRenameNote}
      onMoveNote={onMoveNote}
      folders={allFolderPaths}
      clipboard={clipboard}
      canPaste={canPaste}
      onCopyNote={
        onDuplicateNote
          ? (path, title) => setClipboard({ mode: "copy", path, title })
          : undefined
      }
      onCutNote={
        onMoveNote
          ? (path, title) => setClipboard({ mode: "cut", path, title })
          : undefined
      }
      onPasteInto={pasteInto}
      showControls={showRowControls}
    />
  );

  const bodyContent = (
    <div
      className={cx(styles.body, rootDragOver && styles.rootDragOver)}
      onDragOver={(event) => {
        if (!onMoveNote) {
          return;
        }
        event.preventDefault();
        setRootDragOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setRootDragOver(false);
        }
      }}
      onDrop={(event) => {
        if (!onMoveNote) {
          return;
        }
        event.preventDefault();
        setRootDragOver(false);
        const draggedPath = event.dataTransfer.getData("text/plain");
        if (draggedPath) {
          onMoveNote(draggedPath, "notes");
        }
      }}
    >
      {loading ? (
        <div className={styles.feedback} role="status">
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
          <span>{t("notes.loadingNotes")}</span>
        </div>
      ) : errorKey ? (
        <div className={cx(styles.feedback, styles.error)} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{t(`errors.${errorKey}`)}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        </div>
      ) : searching ? (
        <SearchList
          query={trimmedQuery}
          results={searchResults}
          loading={searchLoading}
          errorKey={searchErrorKey}
          selectedPath={selectedPath}
          onSelectNote={onSelectNote}
          onDeleteNote={onDeleteNote}
          onRenameNote={onRenameNote}
        />
      ) : !hasTreeContent ? (
        <div className={styles.feedback}>
          <FileText aria-hidden="true" />
          <strong>{t("notes.emptyListTitle")}</strong>
          <span>{t("notes.emptyListBody")}</span>
        </div>
      ) : (
        <ul className={styles.list} aria-label={t("notes.title")}>
          {tree.folders.map((folder) => (
            <FolderRow
              key={folder.diskPath}
              node={folder}
              selectedPath={selectedPath}
              sortMode={sortMode}
              favoriteSet={favoriteSet}
              folders={allFolderPaths}
              onSelectNote={onSelectNote}
              onDeleteNote={onDeleteNote}
              onToggleFavorite={onToggleFavorite}
              onRenameNote={onRenameNote}
              onMoveNote={onMoveNote}
              onFolderDragOver={() => setRootDragOver(false)}
              onNewNoteInFolder={newNoteInFolder}
              onCreateSubfolder={
                onCreateFolder
                  ? (parentFolder, name) =>
                      onCreateFolder(`${parentFolder}/${name}`)
                  : undefined
              }
              onRenameFolder={onRenameFolder}
              onDeleteFolder={onDeleteFolder}
              clipboard={clipboard}
              canPaste={canPaste}
              onCopyNote={
                onDuplicateNote
                  ? (path, title) => setClipboard({ mode: "copy", path, title })
                  : undefined
              }
              onCutNote={
                onMoveNote
                  ? (path, title) => setClipboard({ mode: "cut", path, title })
                  : undefined
              }
              onPasteInto={pasteInto}
              showControls={showRowControls}
            />
          ))}
          {tree.rootNotes.map(renderNote)}
        </ul>
      )}
    </div>
  );

  return (
    <aside
      className={cx(styles.panel, open && styles.open)}
      aria-label={t("notes.title")}
      aria-hidden={hiddenOnMobile || undefined}
      {...(hiddenOnMobile ? { inert: "" } : {})}
    >
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h2 className={styles.title}>{t("notes.title")}</h2>
          <span className={styles.count}>
            {t("notes.noteCount", { count: notes.length })}
          </span>
        </div>
        <div className={styles.headerActions}>
          {onCreateFolder ? (
            <IconButton
              label={t("notes.newFolder")}
              icon={<FolderPlus aria-hidden="true" />}
              size="sm"
              onClick={() => setCreateFolderOpen(true)}
            />
          ) : null}
          <IconButton
            label={t("notes.newNote")}
            icon={<PlusIcon />}
            size="sm"
            onClick={onNewNote}
          />
        </div>
      </div>

      <div className={styles.searchRow}>
        <Search className={styles.searchIcon} aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="search"
          className={styles.searchInput}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClearSearch();
            }
          }}
          placeholder={t("notes.searchPlaceholder")}
          aria-label={t("notes.searchLabel")}
        />
        {query ? (
          <button
            type="button"
            className={styles.clearButton}
            aria-label={t("notes.clearSearch")}
            title={t("notes.clearSearch")}
            onClick={onClearSearch}
          >
            <X aria-hidden="true" />
          </button>
        ) : (
          <kbd className={styles.searchKbd}>{t("notes.searchShortcut")}</kbd>
        )}
      </div>

      {!searching && notes.length > 0 ? (
        <div
          className={styles.sortGroup}
          role="group"
          aria-label={t("notes.sortLabel")}
        >
          <button
            type="button"
            className={cx(styles.sortButton, sortMode === "recent" && styles.sortActive)}
            aria-pressed={sortMode === "recent"}
            onClick={() => onSortChange?.("recent")}
          >
            {t("notes.sortRecent")}
          </button>
          <button
            type="button"
            className={cx(styles.sortButton, sortMode === "alpha" && styles.sortActive)}
            aria-pressed={sortMode === "alpha"}
            onClick={() => onSortChange?.("alpha")}
          >
            {t("notes.sortAlpha")}
          </button>
        </div>
      ) : null}

      {!loading && !errorKey && !searching ? (
        <ContextMenu.Root>
          <ContextMenu.Trigger asChild>{bodyContent}</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content className={styles.actionsMenu} collisionPadding={8}>
              <ContextMenu.Item className={styles.actionsItem} onSelect={onNewNote}>
                <FilePlus2 aria-hidden="true" />
                <span>{t("notes.newNoteInRoot")}</span>
              </ContextMenu.Item>
              {onCreateFolder ? (
                <ContextMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => setCreateFolderOpen(true)}
                >
                  <FolderPlus aria-hidden="true" />
                  <span>{t("notes.newFolder")}</span>
                </ContextMenu.Item>
              ) : null}
              {canPaste ? (
                <ContextMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => pasteInto("notes")}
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

      <CreateFolderDialog
        open={createFolderOpen}
        onOpenChange={setCreateFolderOpen}
        onCreate={createFolder}
      />
      {onRenameNote ? (
        <RenameNoteDialog
          open={selectedRenamePath !== null}
          onOpenChange={(next) => {
            if (!next) {
              setSelectedRenamePath(null);
            }
          }}
          oldPath={selectedRenamePath ?? selectedPath ?? ""}
          onRename={onRenameNote}
        />
      ) : null}
    </aside>
  );
}

function PlusIcon() {
  return <FilePlus2 aria-hidden="true" />;
}

interface FolderRowProps {
  node: FolderNode;
  selectedPath: string | null;
  sortMode: NoteSortMode;
  favoriteSet: Set<string>;
  folders: string[];
  onSelectNote: (path: string, title: string) => void;
  onDeleteNote?: (path: string, title: string) => void;
  onToggleFavorite?: (path: string, favorite: boolean) => void;
  onRenameNote?: (oldPath: string, newPath: string) => void;
  onMoveNote?: (path: string, destinationFolder: string) => void;
  onFolderDragOver?: () => void;
  onNewNoteInFolder?: (folder: string) => void;
  onCreateSubfolder?: (parentFolder: string, name: string) => void;
  onRenameFolder?: (oldFolder: string, newFolder: string) => void;
  onDeleteFolder?: (folder: string) => void;
  clipboard?: { mode: "copy" | "cut"; path: string; title: string } | null;
  canPaste?: boolean;
  onCopyNote?: (path: string, title: string) => void;
  onCutNote?: (path: string, title: string) => void;
  onPasteInto?: (destinationFolder: string) => void;
  showControls: boolean;
}

function FolderRow({
  node,
  selectedPath,
  sortMode,
  favoriteSet,
  folders,
  onSelectNote,
  onDeleteNote,
  onToggleFavorite,
  onRenameNote,
  onMoveNote,
  onFolderDragOver,
  onNewNoteInFolder,
  onCreateSubfolder,
  onRenameFolder,
  onDeleteFolder,
  clipboard,
  canPaste,
  onCopyNote,
  onCutNote,
  onPasteInto,
  showControls,
}: FolderRowProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [subfolderOpen, setSubfolderOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const sortedNotes = useMemo(
    () => [...node.notes].sort(compareNotes(sortMode)),
    [node.notes, sortMode],
  );

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
    const path = event.dataTransfer.getData("text/plain");
    if (path) {
      onMoveNote?.(path, node.diskPath);
    }
  };

  const folderRow = (
    <div
      className={cx(styles.folderRow, dragOver && styles.folderDragOver)}
      onDragOver={(event) => {
        if (!onMoveNote) {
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
            setDeleteOpen(true);
          } else if (
            (event.ctrlKey || event.metaKey) &&
            !event.altKey &&
            !event.shiftKey &&
            event.key.toLowerCase() === "v" &&
            canPaste &&
            onPasteInto
          ) {
            event.preventDefault();
            event.stopPropagation();
            onPasteInto(node.diskPath);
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
        <span className={styles.folderCount}>
          {t("notes.folderNoteCount", { count: node.notes.length })}
        </span>
      </button>
    </div>
  );

  return (
    <li className={styles.folderItem}>
      {onNewNoteInFolder || onRenameFolder || onDeleteFolder || canPaste ? (
        <ContextMenu.Root>
          <ContextMenu.Trigger asChild>{folderRow}</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content
              className={styles.actionsMenu}
              collisionPadding={8}
              sideOffset={4}
            >
              {onNewNoteInFolder ? (
                <ContextMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => onNewNoteInFolder(node.diskPath)}
                >
                  <FilePlus2 aria-hidden="true" />
                  <span>{t("notes.newNoteInFolder")}</span>
                </ContextMenu.Item>
              ) : null}
              {onCreateSubfolder ? (
                <ContextMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => setSubfolderOpen(true)}
                >
                  <FolderPlus aria-hidden="true" />
                  <span>{t("notes.newSubfolder")}</span>
                </ContextMenu.Item>
              ) : null}
              {onRenameFolder ? (
                <ContextMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => setRenameOpen(true)}
                >
                  <Pencil aria-hidden="true" />
                  <span>{t("notes.renameFolder")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    F2
                  </span>
                </ContextMenu.Item>
              ) : null}
              {canPaste && onPasteInto ? (
                <ContextMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => onPasteInto(node.diskPath)}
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
                  <ContextMenu.Separator className={styles.actionsSeparator} />
                  <ContextMenu.Item
                    className={cx(styles.actionsItem, styles.actionsDanger)}
                    onSelect={() => setDeleteOpen(true)}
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
            <FolderRow
              key={child.diskPath}
              node={child}
              selectedPath={selectedPath}
              sortMode={sortMode}
              favoriteSet={favoriteSet}
              folders={folders}
              onSelectNote={onSelectNote}
              onDeleteNote={onDeleteNote}
              onToggleFavorite={onToggleFavorite}
              onRenameNote={onRenameNote}
              onMoveNote={onMoveNote}
              onFolderDragOver={onFolderDragOver}
              onNewNoteInFolder={onNewNoteInFolder}
              onCreateSubfolder={onCreateSubfolder}
              onRenameFolder={onRenameFolder}
              onDeleteFolder={onDeleteFolder}
              clipboard={clipboard}
              canPaste={canPaste}
              onCopyNote={onCopyNote}
              onCutNote={onCutNote}
              onPasteInto={onPasteInto}
              showControls={showControls}
            />
          ))}
          {sortedNotes.map((note) => (
            <NoteRow
              key={note.path}
              path={note.path}
              title={note.title}
              selected={note.path === selectedPath}
              favorite={favoriteSet.has(note.path)}
              onSelectNote={onSelectNote}
              onDeleteNote={onDeleteNote}
              onToggleFavorite={onToggleFavorite}
              onRenameNote={onRenameNote}
              onMoveNote={onMoveNote}
              folders={folders}
              clipboard={clipboard}
              canPaste={canPaste}
              onCopyNote={onCopyNote}
              onCutNote={onCutNote}
              onPasteInto={onPasteInto}
              showControls={showControls}
            />
          ))}
        </ul>
      ) : null}
      {onCreateSubfolder ? (
        <CreateFolderDialog
          open={subfolderOpen}
          onOpenChange={setSubfolderOpen}
          onCreate={(name) => {
            onCreateSubfolder(node.diskPath, name);
            setExpanded(true);
          }}
        />
      ) : null}
      {onRenameFolder ? (
        <RenameFolderDialog
          open={renameOpen}
          onOpenChange={setRenameOpen}
          oldFolder={node.diskPath}
          onRename={onRenameFolder}
        />
      ) : null}
      {onDeleteFolder ? (
        <DeleteFolderDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          folder={node.diskPath}
          onDelete={onDeleteFolder}
        />
      ) : null}
    </li>
  );
}

interface SearchListProps {
  query: string;
  results: SearchHit[] | null;
  loading: boolean;
  errorKey: string | null;
  selectedPath: string | null;
  onSelectNote: (path: string, title: string) => void;
  onDeleteNote?: (path: string, title: string) => void;
  onRenameNote?: (oldPath: string, newPath: string) => void;
}

function SearchList({
  query,
  results,
  loading,
  errorKey,
  selectedPath,
  onSelectNote,
  onDeleteNote,
  onRenameNote,
}: SearchListProps) {
  const { t } = useTranslation();

  if (loading) {
    return (
      <div className={styles.feedback} role="status">
        <LoaderCircle className={styles.spinner} aria-hidden="true" />
        <span>{t("notes.searching")}</span>
      </div>
    );
  }

  if (errorKey) {
    return (
      <div className={cx(styles.feedback, styles.error)} role="alert">
        <AlertTriangle aria-hidden="true" />
        <span>{t(`errors.${errorKey}`)}</span>
      </div>
    );
  }

  if (!results || results.length === 0) {
    return (
      <div className={styles.feedback}>
        <Search aria-hidden="true" />
        <span>{t("notes.searchEmpty", { query })}</span>
      </div>
    );
  }

  return (
    <ul className={styles.list} aria-label={t("notes.searchResults")}>
      {results.map((hit) => (
        <NoteRow
          key={hit.path}
          path={hit.path}
          title={hit.title}
          selected={hit.path === selectedPath}
          snippet={hit.snippet}
          onSelectNote={onSelectNote}
          onDeleteNote={onDeleteNote}
          onRenameNote={onRenameNote}
        />
      ))}
    </ul>
  );
}

interface NoteRowProps {
  path: string;
  title: string;
  selected: boolean;
  snippet?: string;
  favorite?: boolean;
  folders?: string[];
  onSelectNote: (path: string, title: string) => void;
  onDeleteNote?: (path: string, title: string) => void;
  onToggleFavorite?: (path: string, favorite: boolean) => void;
  onRenameNote?: (oldPath: string, newPath: string) => void;
  onMoveNote?: (path: string, destinationFolder: string) => void;
  clipboard?: { mode: "copy" | "cut"; path: string; title: string } | null;
  canPaste?: boolean;
  onCopyNote?: (path: string, title: string) => void;
  onCutNote?: (path: string, title: string) => void;
  onPasteInto?: (destinationFolder: string) => void;
  showControls?: boolean;
}

function NoteRow({
  path,
  title,
  selected,
  snippet,
  favorite = false,
  folders = [],
  onSelectNote,
  onDeleteNote,
  onToggleFavorite,
  onRenameNote,
  onMoveNote,
  clipboard,
  canPaste = false,
  onCopyNote,
  onCutNote,
  onPasteInto,
  showControls = false,
}: NoteRowProps) {
  const { t } = useTranslation();
  const [renameOpen, setRenameOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const openNote = () => onSelectNote(path, title);
  const currentFolder = path.split("/").slice(0, -1).join("/");
  const pasteDestination = currentFolder || "notes";
  const isCut = clipboard?.mode === "cut" && clipboard.path === path;
  const nested = isNoteNested(path);

  return (
    <li
      className={styles.noteItem}
      draggable={Boolean(onMoveNote)}
      onDragStart={(event) => {
        if (!onMoveNote) {
          return;
        }
        event.dataTransfer.setData("text/plain", path);
        event.dataTransfer.effectAllowed = "move";
      }}
    >
      <NoteContextMenu
        path={path}
        title={title}
        onOpen={openNote}
        onRename={onRenameNote ? () => setRenameOpen(true) : undefined}
        onDelete={onDeleteNote ? () => onDeleteNote(path, title) : undefined}
        onCopyFile={onCopyNote ? () => onCopyNote(path, title) : undefined}
        onCutFile={onCutNote ? () => onCutNote(path, title) : undefined}
        onPasteFile={onPasteInto ? () => onPasteInto(pasteDestination) : undefined}
        canPasteFile={canPaste}
        isNested={nested}
        folders={folders}
        onMoveToRoot={onMoveNote ? () => onMoveNote(path, "notes") : undefined}
        onMoveToFolder={
          onMoveNote ? (destination) => onMoveNote(path, destination) : undefined
        }
      >
        <button
          type="button"
          className={cx(
            styles.noteButton,
            selected && styles.selected,
            isCut && styles.cutNote,
          )}
          aria-current={selected ? "page" : undefined}
          aria-label={t("notes.openNoteNamed", { title })}
          onClick={openNote}
          onKeyDown={(event) => {
            if (hasOpenDialog() || isEditableElement(event.target)) {
              return;
            }
            if (
              event.key === "F2" &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.altKey &&
              onRenameNote
            ) {
              event.preventDefault();
              event.stopPropagation();
              setRenameOpen(true);
              return;
            }
            if (
              event.key === "Delete" &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.altKey &&
              !event.shiftKey &&
              onDeleteNote
            ) {
              event.preventDefault();
              event.stopPropagation();
              onDeleteNote(path, title);
              return;
            }
            const modifier = event.ctrlKey || event.metaKey;
            if (!modifier || event.altKey || event.shiftKey) {
              return;
            }
            const lower = event.key.toLowerCase();
            if (lower === "c" && onCopyNote) {
              const selection = window.getSelection()?.toString();
              if (selection) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              onCopyNote(path, title);
            } else if (lower === "x" && onCutNote) {
              event.preventDefault();
              event.stopPropagation();
              onCutNote(path, title);
            } else if (lower === "v" && canPaste && onPasteInto) {
              event.preventDefault();
              event.stopPropagation();
              onPasteInto(pasteDestination);
            }
          }}
          title={path}
        >
          <span className={styles.noteTitle}>{title}</span>
          <span className={styles.notePath}>{path}</span>
          {snippet ? (
            <span className={styles.snippet}>
              <SnippetText text={snippet} />
            </span>
          ) : null}
        </button>
      </NoteContextMenu>
      {showControls && onToggleFavorite ? (
        <button
          type="button"
          className={cx(styles.favoriteButton, favorite && styles.favoriteActive)}
          aria-label={
            favorite
              ? t("notes.favoriteRemove", { title })
              : t("notes.favoriteAdd", { title })
          }
          aria-pressed={favorite}
          onClick={() => onToggleFavorite(path, !favorite)}
        >
          <Star aria-hidden="true" />
        </button>
      ) : null}
      {showControls && (onRenameNote || onMoveNote) ? (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className={styles.actionsButton}
              aria-label={t("notes.actionsNamed", { title })}
            >
              <MoreHorizontal aria-hidden="true" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className={styles.actionsMenu}
              collisionPadding={8}
              sideOffset={4}
              align="end"
            >
              {onRenameNote ? (
                <DropdownMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => setRenameOpen(true)}
                >
                  <Pencil aria-hidden="true" />
                  <span>{t("notes.renameAction")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    F2
                  </span>
                </DropdownMenu.Item>
              ) : null}
              {onCopyNote ? (
                <DropdownMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => onCopyNote(path, title)}
                >
                  <Copy aria-hidden="true" />
                  <span>{t("documents.contextCopy")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    Ctrl+C
                  </span>
                </DropdownMenu.Item>
              ) : null}
              {onCutNote ? (
                <DropdownMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => onCutNote(path, title)}
                >
                  <Scissors aria-hidden="true" />
                  <span>{t("documents.contextCut")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    Ctrl+X
                  </span>
                </DropdownMenu.Item>
              ) : null}
              {canPaste && onPasteInto ? (
                <DropdownMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => onPasteInto(pasteDestination)}
                >
                  <Clipboard aria-hidden="true" />
                  <span>{t("documents.contextPaste")}</span>
                  <span className={styles.shortcut} aria-hidden="true">
                    Ctrl+V
                  </span>
                </DropdownMenu.Item>
              ) : null}
              {onMoveNote ? (
                <DropdownMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => setMoveOpen(true)}
                >
                  <Folder aria-hidden="true" />
                  <span>{t("notes.moveAction")}</span>
                </DropdownMenu.Item>
              ) : null}
              {nested && onMoveNote ? (
                <DropdownMenu.Item
                  className={styles.actionsItem}
                  onSelect={() => onMoveNote(path, "notes")}
                >
                  <CornerUpLeft aria-hidden="true" />
                  <span>{t("notes.moveToRoot")}</span>
                </DropdownMenu.Item>
              ) : null}
              {onDeleteNote ? (
                <>
                  <DropdownMenu.Separator className={styles.actionsSeparator} />
                  <DropdownMenu.Item
                    className={cx(styles.actionsItem, styles.actionsDanger)}
                    onSelect={() => onDeleteNote(path, title)}
                  >
                    <Trash2 aria-hidden="true" />
                    <span>{t("notes.contextDelete")}</span>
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
      {onRenameNote ? (
        <RenameNoteDialog
          open={renameOpen}
          onOpenChange={setRenameOpen}
          oldPath={path}
          onRename={onRenameNote}
        />
      ) : null}
      {onMoveNote ? (
        <MoveNoteDialog
          open={moveOpen}
          onOpenChange={setMoveOpen}
          path={path}
          defaultFolder=""
          onMove={onMoveNote}
        />
      ) : null}
    </li>
  );
}

interface CreateFolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (folder: string) => void;
}

function CreateFolderDialog({
  open,
  onOpenChange,
  onCreate,
}: CreateFolderDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const [folder, setFolder] = useState("");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) {
          setFolder("");
        }
      }}
      title={t("notes.newFolder")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form={formId}>
            {t("notes.createFolder")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.dialogForm}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = folder.trim();
          if (trimmed) {
            onCreate(trimmed);
          }
        }}
      >
        <Input
          label={t("notes.folderNameLabel")}
          placeholder={t("notes.folderNamePlaceholder")}
          value={folder}
          onChange={(event) => setFolder(event.target.value)}
          autoFocus
        />
      </form>
    </Dialog>
  );
}

interface RenameFolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  oldFolder: string;
  onRename: (oldFolder: string, newFolder: string) => void;
}

function RenameFolderDialog({
  open,
  onOpenChange,
  oldFolder,
  onRename,
}: RenameFolderDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const [folder, setFolder] = useState(oldFolder);

  useEffect(() => {
    if (open) {
      setFolder(oldFolder);
    }
  }, [oldFolder, open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) {
          setFolder(oldFolder);
        }
      }}
      title={t("notes.renameFolder")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form={formId}>
            {t("notes.renameConfirm")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.dialogForm}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = folder.trim();
          if (trimmed && trimmed !== oldFolder) {
            onRename(oldFolder, trimmed);
            onOpenChange(false);
          }
        }}
      >
        <Input
          label={t("notes.folderNameLabel")}
          value={folder}
          onChange={(event) => setFolder(event.target.value)}
          autoFocus
        />
      </form>
    </Dialog>
  );
}

interface DeleteFolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folder: string;
  onDelete: (folder: string) => void;
}

function DeleteFolderDialog({
  open,
  onOpenChange,
  folder,
  onDelete,
}: DeleteFolderDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("notes.deleteFolder")}
      description={t("notes.deleteFolderDescription", { folder })}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              onDelete(folder);
              onOpenChange(false);
            }}
          >
            {t("notes.deleteFolder")}
          </Button>
        </>
      }
    />
  );
}

interface RenameNoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  oldPath: string;
  onRename: (oldPath: string, newPath: string) => void;
}

function RenameNoteDialog({
  open,
  onOpenChange,
  oldPath,
  onRename,
}: RenameNoteDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const [path, setPath] = useState(oldPath);

  useEffect(() => {
    if (open) {
      setPath(oldPath);
    }
  }, [oldPath, open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) {
          setPath(oldPath);
        }
      }}
      title={t("notes.renameTitle")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form={formId}>
            {t("notes.renameConfirm")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.dialogForm}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = path.trim();
          if (trimmed && trimmed !== oldPath) {
            onRename(oldPath, trimmed);
            onOpenChange(false);
          }
        }}
      >
        <Input
          label={t("notes.renamePathLabel")}
          value={path}
          onChange={(event) => setPath(event.target.value)}
          autoFocus
        />
      </form>
    </Dialog>
  );
}

interface MoveNoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  path: string;
  defaultFolder: string;
  onMove: (path: string, destinationFolder: string) => void;
}

function MoveNoteDialog({
  open,
  onOpenChange,
  path,
  defaultFolder,
  onMove,
}: MoveNoteDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const [folder, setFolder] = useState(defaultFolder);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) {
          setFolder(defaultFolder);
        }
      }}
      title={t("notes.moveTitle")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form={formId}>
            {t("notes.moveConfirm")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.dialogForm}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = folder.trim();
          onMove(path, trimmed || "notes");
          onOpenChange(false);
        }}
      >
        <Input
          label={t("notes.moveFolderLabel")}
          placeholder={t("notes.folderPlaceholder")}
          hint={t("notes.moveRootHint")}
          value={folder}
          onChange={(event) => setFolder(event.target.value)}
          autoFocus
        />
      </form>
    </Dialog>
  );
}

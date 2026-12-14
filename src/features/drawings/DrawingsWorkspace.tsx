import {
  Component,
  forwardRef,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  LoaderCircle,
  PanelLeft,
  PenTool,
  Save,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import { isTauri, type VaultSummary } from "@/shared/lib/tauri";
import { subscribeToDriveEvents } from "@/features/drive/drive";
import {
  canHandleRenameShortcut,
  documentErrorKey,
  documentPathForTitle,
  drawingsApi,
  hasOpenDialog,
  isEditableElement,
  moveDocumentToFolder,
  type FileDocument,
  type FileSummary,
  type OpenDocumentRequest,
} from "@/shared/documents/documents";
import { parseDrawingSceneAsync } from "@/features/drawings/drawingScene";
import { useTheme } from "@/shared/lib/theme";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { DocumentListPanel } from "@/shared/documents/DocumentListPanel";
import {
  DocumentSaveIndicator,
  type DocumentSaveStatus,
} from "@/shared/documents/DocumentSaveStatus";
import { CreateDocumentDialog } from "@/shared/documents/CreateDocumentDialog";
import { DeleteDocumentDialog } from "@/shared/documents/DeleteDocumentDialog";
import { RenameDocumentDialog } from "@/shared/documents/RenameDocumentDialog";
import { CollaborationDialog } from "@/features/drawings/CollaborationDialog";
import { CloseGuardDialog } from "@/shared/layout/CloseGuardDialog";
import { useDrawingCollab } from "@/features/drawings/useDrawingCollab";
import { useCloseGuard } from "@/shared/hooks/useCloseGuard";
import { cx } from "@/shared/lib/cx";
import styles from "@/features/drawings/DrawingsWorkspace.module.css";

const DrawingEditor = lazy(() => import("@/features/drawings/DrawingEditor"));

const AUTOSAVE_DELAY = 1000;

interface EditorBoundaryProps {
  fallback: ReactNode;
  children?: ReactNode;
}

class EditorBoundary extends Component<EditorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export interface DocumentWorkspaceHandle {
  flush: () => Promise<boolean>;
  toggleListPanel?: () => void;
  openListPanel?: () => void;
}

export interface DrawingsWorkspaceProps {
  vault: VaultSummary;
  active?: boolean;
  openRequest?: OpenDocumentRequest | null;
  newDrawingRequest?: number;
  openListRequest?: number;
  onOpenSettings?: () => void;
}

export const DrawingsWorkspace = forwardRef<
  DocumentWorkspaceHandle,
  DrawingsWorkspaceProps
>(function DrawingsWorkspace(
  {
    vault,
    active = true,
    openRequest,
    newDrawingRequest,
    openListRequest,
    onOpenSettings,
  },
  ref,
) {
  const { t, i18n } = useTranslation();
  const { resolved: theme } = useTheme();
  const isMobile = useMediaQuery("(max-width: 900px)");

  const activeDocumentRef = useRef<FileDocument | null>(null);
  const editorApiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const activeTitleRef = useRef("");
  const draftRef = useRef("");
  const savedContentRef = useRef("");
  const savedMtimeRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const savePromiseRef = useRef<Promise<boolean> | null>(null);
  const enqueueSaveRef = useRef<(force: boolean) => Promise<boolean>>(async () => true);
  const lastSaveErrorRef = useRef<unknown>(null);
  const deletingRef = useRef(false);
  const loadTokenRef = useRef(0);

  const [drawings, setDrawings] = useState<FileSummary[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [createFolderTarget, setCreateFolderTarget] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [activeDocument, setActiveDocument] = useState<FileDocument | null>(null);
  const [activeTitle, setActiveTitle] = useState("");
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorData, setEditorData] = useState<ExcalidrawInitialDataState | null>(null);
  const [editorExtras, setEditorExtras] = useState<Record<string, unknown>>({});
  const [editorNonce, setEditorNonce] = useState(0);
  const [saveStatus, setSaveStatus] = useState<DocumentSaveStatus>("idle");
  const [saveErrorKey, setSaveErrorKey] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<FileSummary | null>(null);
  const [renameTarget, setRenameTarget] = useState<FileSummary | null>(null);
  const [listPanelOpen, setListPanelOpen] = useState(false);
  const [collabOpen, setCollabOpen] = useState(false);
  const [blockedSwitch, setBlockedSwitch] = useState<{
    title: string;
    errorKey: string | null;
  } | null>(null);
  const editorFlushRef = useRef<(() => Promise<string | null>) | null>(null);

  const language = i18n.resolvedLanguage?.startsWith("es") ? "es-ES" : "en";

  const collab = useDrawingCollab(
    activeDocument ? `${activeDocument.path}:${editorNonce}` : null,
    () => editorApiRef.current,
  );

  useEffect(() => {
    setCollabOpen(false);
  }, [activeDocument?.path, editorNonce]);

  const clearSaveTimer = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const loadDrawings = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const [list, folderList] = await Promise.all([
        drawingsApi.listDrawings(),
        typeof drawingsApi.listFolders === "function"
          ? drawingsApi.listFolders().catch(() => [] as string[])
          : Promise.resolve([] as string[]),
      ]);
      setDrawings(list);
      setFolders(folderList);
    } catch (cause) {
      const key = documentErrorKey(cause);
      setListError(key === "notTauri" ? null : key);
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDrawings();
  }, [loadDrawings]);

  useEffect(() => {
    if (!isTauri) {
      return;
    }
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void subscribeToDriveEvents({
      onDone: (summary) => {
        if (disposed) {
          return;
        }
        if ((summary?.downloaded ?? 0) > 0 || (summary?.conflicts ?? 0) > 0) {
          void loadDrawings();
        }
      },
    }).then((stop) => {
      if (disposed) {
        stop();
      } else {
        unsubscribe = stop;
      }
    });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [loadDrawings]);

  const applyDocument = useCallback(
    async (
      document: FileDocument,
      title?: string,
      options?: { remount?: boolean },
    ): Promise<boolean> => {
      clearSaveTimer();
      const token = ++loadTokenRef.current;
      const resolvedTitle =
        document.title?.trim() ||
        title?.trim() ||
        activeTitleRef.current ||
        t("documents.untitled");
      const parsed = await parseDrawingSceneAsync(document.content);
      if (token !== loadTokenRef.current) {
        return false;
      }
      activeDocumentRef.current = document;
      if (options?.remount) {
        editorApiRef.current = null;
      }
      activeTitleRef.current = resolvedTitle;
      draftRef.current = document.content;
      savedContentRef.current = document.content;
      savedMtimeRef.current = document.mtime;
      dirtyRef.current = false;
      lastSaveErrorRef.current = null;
      setActiveDocument(document);
      setActiveTitle(resolvedTitle);
      setSelectedPath(document.path);
      setEditorLoading(false);
      setSaveErrorKey(null);
      setBlockedSwitch(null);
      if (options?.remount) {
        setEditorNonce((value) => value + 1);
      }

      if (!parsed) {
        setEditorData(null);
        setEditorExtras({});
        setEditorError("invalidContent");
        setSaveStatus("idle");
        return false;
      }

      setEditorData(parsed.initialData);
      setEditorExtras(parsed.extras);
      setEditorError(null);
      setSaveStatus("saved");
      return true;
    },
    [clearSaveTimer, t],
  );

  const runSave = useCallback(
    async (force: boolean): Promise<boolean> => {
      const document = activeDocumentRef.current;
      if (!document) {
        return true;
      }
      const flushed = await editorFlushRef.current?.();
      if (flushed !== null && flushed !== undefined) {
        draftRef.current = flushed;
      }
      const content = draftRef.current;
      const expectedMtime = force ? null : savedMtimeRef.current;

      setSaveStatus("saving");
      setSaveErrorKey(null);

      try {
        const result = await drawingsApi.saveDrawing(
          document.path,
          content,
          expectedMtime,
        );
        if (activeDocumentRef.current?.path !== document.path) {
          return true;
        }

        lastSaveErrorRef.current = null;
        savedContentRef.current = content;
        savedMtimeRef.current = result.mtime;
        setDrawings((current) =>
          current.map((item) =>
            item.path === document.path ? { ...item, mtime: result.mtime } : item,
          ),
        );

        if (draftRef.current === content) {
          dirtyRef.current = false;
          setSaveStatus("saved");
        } else {
          dirtyRef.current = true;
          setSaveStatus("unsaved");
          clearSaveTimer();
          saveTimerRef.current = window.setTimeout(() => {
            saveTimerRef.current = null;
            void enqueueSaveRef.current(false);
          }, AUTOSAVE_DELAY);
        }

        setBlockedSwitch(null);
        return true;
      } catch (cause) {
        lastSaveErrorRef.current = cause;
        const key = documentErrorKey(cause);
        if (activeDocumentRef.current?.path === document.path) {
          setSaveErrorKey(key);
          setSaveStatus(key === "contentConflict" ? "conflict" : "error");
        }
        return false;
      }
    },
    [clearSaveTimer],
  );

  const enqueueSave = useCallback(
    async (force: boolean): Promise<boolean> => {
      clearSaveTimer();
      const path = activeDocumentRef.current?.path;
      if (!path) {
        return true;
      }
      if (deletingRef.current) {
        return true;
      }

      while (savePromiseRef.current) {
        const pendingSaved = await savePromiseRef.current;
        if (!pendingSaved) {
          return false;
        }
      }

      if (activeDocumentRef.current?.path !== path || deletingRef.current) {
        return true;
      }

      let shouldForce = force;
      while (
        activeDocumentRef.current?.path === path &&
        (dirtyRef.current || shouldForce)
      ) {
        clearSaveTimer();
        const promise = runSave(shouldForce);
        shouldForce = false;
        savePromiseRef.current = promise;
        let saved = false;
        try {
          saved = await promise;
        } finally {
          if (savePromiseRef.current === promise) {
            savePromiseRef.current = null;
          }
        }
        if (!saved) {
          return false;
        }
      }

      return true;
    },
    [clearSaveTimer, runSave],
  );

  useEffect(() => {
    enqueueSaveRef.current = enqueueSave;
  }, [enqueueSave]);

  const scheduleAutosaveIfDirty = useCallback(() => {
    if (!dirtyRef.current) {
      return;
    }
    clearSaveTimer();
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void enqueueSaveRef.current(false);
    }, AUTOSAVE_DELAY);
  }, [clearSaveTimer]);

  useEffect(() => {
    return () => {
      clearSaveTimer();
      void enqueueSaveRef.current(false);
    };
  }, [clearSaveTimer]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current && !savePromiseRef.current) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
      void enqueueSaveRef.current(false);
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      flush: () => enqueueSave(false),
      toggleListPanel: () => setListPanelOpen((value) => !value),
      openListPanel: () => setListPanelOpen(true),
    }),
    [enqueueSave],
  );

  const closeGuard = useCloseGuard({
    hasUnsavedWork: () => dirtyRef.current || savePromiseRef.current !== null,
    flush: () => enqueueSave(false),
    getErrorKey: () =>
      lastSaveErrorRef.current
        ? documentErrorKey(lastSaveErrorRef.current)
        : saveErrorKey,
  });

  const handleEditorDirty = useCallback(() => {
    dirtyRef.current = true;
    setSaveStatus((prev) => (prev === "unsaved" ? prev : "unsaved"));
    setSaveErrorKey((prev) => (prev === null ? prev : null));
  }, []);

  const handleEditorChange = useCallback(
    (content: string) => {
      draftRef.current = content;
      const dirty = content !== savedContentRef.current;
      dirtyRef.current = dirty;
      if (dirty) {
        setSaveStatus((prev) => (prev === "unsaved" ? prev : "unsaved"));
        setSaveErrorKey((prev) => (prev === null ? prev : null));
        scheduleAutosaveIfDirty();
      } else {
        clearSaveTimer();
        setSaveStatus((prev) => (prev === "saved" ? prev : "saved"));
        setSaveErrorKey((prev) => (prev === null ? prev : null));
      }
    },
    [clearSaveTimer, scheduleAutosaveIfDirty],
  );

    const selectDocument = useCallback(
      async (path: string, title: string) => {
        if (isMobile) {
          setListPanelOpen(false);
        }
        if (activeDocumentRef.current?.path === path) {
        return;
      }
      if (saveStatus === "conflict" || saveStatus === "error") {
        setBlockedSwitch({
          title,
          errorKey:
            saveStatus === "conflict"
              ? "contentConflict"
              : (saveErrorKey ??
                (lastSaveErrorRef.current
                  ? documentErrorKey(lastSaveErrorRef.current)
                  : null)),
        });
        return;
      }
      if (dirtyRef.current || savePromiseRef.current) {
        const saved = await enqueueSave(false);
        if (!saved) {
          setBlockedSwitch({
            title,
            errorKey: lastSaveErrorRef.current
              ? documentErrorKey(lastSaveErrorRef.current)
              : null,
          });
          return;
        }
      }
      setBlockedSwitch(null);

      const token = ++loadTokenRef.current;
      activeTitleRef.current = title;
      setActiveTitle(title);
      setSelectedPath(path);
      setActiveDocument(null);
      activeDocumentRef.current = null;
      setEditorData(null);
      setEditorExtras({});
      setEditorLoading(true);
      setEditorError(null);
      setSaveStatus("idle");
      setSaveErrorKey(null);

      try {
        const document = await drawingsApi.readDrawing(path);
        if (token !== loadTokenRef.current) {
          return;
        }
        await applyDocument(document, title);
      } catch (cause) {
        if (token === loadTokenRef.current) {
          setEditorError(documentErrorKey(cause));
          setEditorLoading(false);
        }
      }
    },
      [applyDocument, enqueueSave, isMobile, saveErrorKey, saveStatus],
    );

    const handledOpenRequestRef = useRef(0);
  useEffect(() => {
    if (!openRequest || openRequest.nonce === handledOpenRequestRef.current) {
      return;
    }
    handledOpenRequestRef.current = openRequest.nonce;
    void selectDocument(openRequest.path, openRequest.title);
  }, [openRequest, selectDocument]);

  const requestCreate = useCallback(async () => {
    if (dirtyRef.current || savePromiseRef.current) {
      const saved = await enqueueSave(false);
      if (!saved) {
        return;
      }
    }
    setCreateOpen(true);
  }, [enqueueSave]);

  const previousNewRequest = useRef(newDrawingRequest ?? 0);
  useEffect(() => {
    const next = newDrawingRequest ?? 0;
    if (next !== previousNewRequest.current) {
      previousNewRequest.current = next;
      void requestCreate();
    }
  }, [newDrawingRequest, requestCreate]);

  const previousOpenListRequest = useRef(0);
  useEffect(() => {
    const next = openListRequest ?? 0;
    if (next > 0 && next !== previousOpenListRequest.current) {
      previousOpenListRequest.current = next;
      setListPanelOpen(true);
    }
  }, [openListRequest]);

  const handleCreate = useCallback(
    async (title: string) => {
      const created = createFolderTarget
        ? await drawingsApi.createDrawing(title, createFolderTarget)
        : await drawingsApi.createDrawing(title);
      setCreateFolderTarget(null);
      const resolvedTitle = created.title?.trim() || title;
      const summary: FileSummary = {
        path: created.path,
        title: resolvedTitle,
        mtime: created.mtime,
      };
      setDrawings((current) =>
        [...current.filter((item) => item.path !== summary.path), summary].sort(
          (left, right) => left.path.localeCompare(right.path),
        ),
      );
      await applyDocument(created, resolvedTitle);
      if (isMobile) {
        setListPanelOpen(false);
      }
    },
    [applyDocument, createFolderTarget, isMobile],
  );

  const handleCreateFolder = useCallback(
    async (folder: string) => {
      await drawingsApi.createFolder(folder);
      await loadDrawings();
    },
    [loadDrawings],
  );

  const handleRenameFolder = useCallback(
    async (oldFolder: string, newFolder: string) => {
      await drawingsApi.renameFolder(oldFolder, newFolder);
      const oldPrefix = `${oldFolder}/`;
      const normalizedNew = newFolder.startsWith("drawings/")
        ? newFolder
        : `drawings/${newFolder}`;
      if (activeDocumentRef.current?.path.startsWith(oldPrefix)) {
        const nextPath = `${normalizedNew}/${activeDocumentRef.current.path.slice(oldPrefix.length)}`;
        activeDocumentRef.current = { ...activeDocumentRef.current, path: nextPath };
        setActiveDocument((current) =>
          current ? { ...current, path: nextPath } : current,
        );
        setSelectedPath(nextPath);
      }
      await loadDrawings();
    },
    [loadDrawings],
  );

  const handleDeleteFolder = useCallback(
    async (folder: string) => {
      await drawingsApi.deleteFolder(folder);
      const prefix = `${folder}/`;
      if (activeDocumentRef.current?.path.startsWith(prefix)) {
        activeDocumentRef.current = null;
        setActiveDocument(null);
        setSelectedPath(null);
        setEditorData(null);
        setSaveStatus("idle");
      }
      await loadDrawings();
    },
    [loadDrawings],
  );

  const handleMoveDrawing = useCallback(
    async (oldPath: string, destinationFolder: string) => {
      const newPath = moveDocumentToFolder(oldPath, destinationFolder, "drawings");
      if (newPath === oldPath) {
        return;
      }
      if (activeDocumentRef.current?.path === oldPath) {
        const saved = await enqueueSave(false);
        if (!saved) {
          return;
        }
      }
      const renamed = await drawingsApi.renameDrawing(oldPath, newPath);
      const resolvedTitle = renamed.title?.trim() || renamed.path;
      setDrawings((current) =>
        current
          .map((item) =>
            item.path === oldPath
              ? { path: renamed.path, title: resolvedTitle, mtime: renamed.mtime }
              : item,
          )
          .sort((left, right) => left.path.localeCompare(right.path)),
      );
      if (activeDocumentRef.current?.path === oldPath) {
        activeDocumentRef.current = renamed;
        setActiveDocument(renamed);
        setSelectedPath(renamed.path);
      }
    },
    [enqueueSave],
  );

  const handleDelete = useCallback(async () => {
    const document = activeDocumentRef.current;
    if (!document) {
      return;
    }
    if (saveStatus === "conflict" || saveStatus === "error") {
      throw (
        lastSaveErrorRef.current ??
        new Error(saveStatus === "conflict" ? "content_conflict" : "io_error")
      );
    }

    const saved = await enqueueSave(false);
    if (!saved) {
      throw lastSaveErrorRef.current ?? new Error("io_error");
    }
    if (activeDocumentRef.current?.path !== document.path) {
      return;
    }

    deletingRef.current = true;
    try {
      await drawingsApi.deleteDrawing(document.path);
    } finally {
      deletingRef.current = false;
    }

    loadTokenRef.current += 1;
    dirtyRef.current = false;
    lastSaveErrorRef.current = null;
    activeDocumentRef.current = null;
    savedMtimeRef.current = null;
    savedContentRef.current = "";
    draftRef.current = "";
    activeTitleRef.current = "";
    setDrawings((current) => current.filter((item) => item.path !== document.path));
    setActiveDocument(null);
    setActiveTitle("");
    setSelectedPath(null);
    setEditorData(null);
    setEditorExtras({});
    setEditorError(null);
    setSaveStatus("idle");
    setSaveErrorKey(null);
    setBlockedSwitch(null);
  }, [enqueueSave, saveStatus]);

  const requestDeleteDrawing = useCallback((item: FileSummary) => {
    if (activeDocumentRef.current?.path === item.path) {
      setDeleteOpen(true);
      return;
    }
    setPendingDelete(item);
  }, []);

  const handleDeletePending = useCallback(async () => {
    if (!pendingDelete) {
      return;
    }
    await drawingsApi.deleteDrawing(pendingDelete.path);
    setDrawings((current) =>
      current.filter((item) => item.path !== pendingDelete.path),
    );
    setPendingDelete(null);
  }, [pendingDelete]);

  const handleDuplicateDrawing = useCallback(
    async (item: FileSummary, destinationFolder?: string) => {
      if (activeDocumentRef.current?.path === item.path) {
        const saved = await enqueueSave(false);
        if (!saved) {
          return;
        }
      }
      const source = await drawingsApi.readDrawing(item.path);
      const itemFolder = item.path.split("/").slice(0, -1).join("/");
      const targetFolder = destinationFolder ?? itemFolder;
      const created = await drawingsApi.createDrawing(
        item.title,
        targetFolder || undefined,
      );
      await drawingsApi.saveDrawing(created.path, source.content, created.mtime);
      await loadDrawings();
    },
    [enqueueSave, loadDrawings],
  );

  const handleRenameDrawing = useCallback(
    async (oldPath: string, newTitle: string) => {
      const newPath = documentPathForTitle(oldPath, newTitle, ".excalidraw");
      if (newPath === oldPath) {
        return;
      }
      if (activeDocumentRef.current?.path === oldPath) {
        const saved = await enqueueSave(false);
        if (!saved) {
          throw lastSaveErrorRef.current ?? new Error("Save failed");
        }
      }

      const renamed = await drawingsApi.renameDrawing(oldPath, newPath);
      const resolvedTitle =
        renamed.title?.trim() || newTitle.trim() || t("documents.untitled");
      const summary: FileSummary = {
        path: renamed.path,
        title: resolvedTitle,
        mtime: renamed.mtime,
      };
      setDrawings((current) =>
        [
          ...current.filter(
            (item) => item.path !== oldPath && item.path !== renamed.path,
          ),
          summary,
        ].sort((left, right) => left.path.localeCompare(right.path)),
      );

      if (activeDocumentRef.current?.path === oldPath) {
        activeDocumentRef.current = renamed;
        activeTitleRef.current = resolvedTitle;
        savedMtimeRef.current = renamed.mtime;
        setActiveDocument(renamed);
        setActiveTitle(resolvedTitle);
        setSelectedPath(renamed.path);
      } else if (selectedPath === oldPath) {
        activeTitleRef.current = resolvedTitle;
        setActiveTitle(resolvedTitle);
        setSelectedPath(renamed.path);
      }
    },
    [enqueueSave, selectedPath, t],
  );

  useEffect(() => {
    if (!active) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!canHandleRenameShortcut(event)) {
        return;
      }
      const targetPath = selectedPath ?? activeDocumentRef.current?.path ?? null;
      if (!targetPath) {
        return;
      }
      const target =
        drawings.find((item) => item.path === targetPath) ??
        (activeDocumentRef.current?.path === targetPath
          ? {
              path: activeDocumentRef.current.path,
              title: activeTitleRef.current || activeDocumentRef.current.title,
              mtime: activeDocumentRef.current.mtime,
            }
          : null);
      if (!target) {
        return;
      }
      event.preventDefault();
      setRenameTarget(target);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, drawings, selectedPath]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = event.metaKey || event.ctrlKey;
      if (!modifier || event.altKey || event.shiftKey || hasOpenDialog()) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "s" && activeDocumentRef.current) {
        event.preventDefault();
        void enqueueSave(false);
      } else if (key === "n" && !isEditableElement(event.target)) {
        event.preventDefault();
        void requestCreate();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, enqueueSave, requestCreate]);

  const handleManualSave = useCallback(() => {
    void enqueueSave(false);
  }, [enqueueSave]);

  const handleOverwrite = useCallback(() => {
    void enqueueSave(true);
  }, [enqueueSave]);

  const reloadActive = useCallback(async () => {
    const document = activeDocumentRef.current;
    if (!document) {
      return;
    }
    clearSaveTimer();
    const token = ++loadTokenRef.current;
    setEditorLoading(true);
    try {
      const fresh = await drawingsApi.readDrawing(document.path);
      if (token !== loadTokenRef.current) {
        return;
      }
      await applyDocument(fresh, undefined, { remount: true });
    } catch (cause) {
      if (token === loadTokenRef.current) {
        setEditorError(documentErrorKey(cause));
      }
    } finally {
      if (token === loadTokenRef.current) {
        setEditorLoading(false);
      }
    }
  }, [applyDocument, clearSaveTimer]);

  const handleReload = useCallback(() => {
    void reloadActive();
  }, [reloadActive]);

  const retryEditor = useCallback(() => {
    if (selectedPath) {
      const title = activeTitleRef.current;
      void (async () => {
        const token = ++loadTokenRef.current;
        setEditorLoading(true);
        setEditorError(null);
        try {
          const document = await drawingsApi.readDrawing(selectedPath);
          if (token !== loadTokenRef.current) {
            return;
          }
          await applyDocument(document, title, { remount: true });
        } catch (cause) {
          if (token === loadTokenRef.current) {
            setEditorError(documentErrorKey(cause));
            setEditorLoading(false);
          }
        }
      })();
    }
  }, [applyDocument, selectedPath]);

  return (
    <main className={styles.workspace}>
      <h1 className="srOnly">{vault.name}</h1>
      <div className={styles.body}>
        <button
          type="button"
          className={cx(styles.backdrop, listPanelOpen && styles.backdropVisible)}
          aria-label={t("drawings.closeList")}
          tabIndex={listPanelOpen ? 0 : -1}
          onClick={() => setListPanelOpen(false)}
        />
        {listPanelOpen ? (
        <DocumentListPanel
          title={t("drawings.title")}
          countLabel={t("drawings.count", { count: drawings.length })}
          newLabel={t("drawings.new")}
          listLabel={t("drawings.listLabel")}
          loadingLabel={t("drawings.loadingList")}
          emptyTitle={t("drawings.emptyListTitle")}
          emptyBody={t("drawings.emptyListBody")}
          icon={<PenTool aria-hidden="true" />}
          items={drawings}
          loading={listLoading}
          errorKey={listError}
          selectedPath={selectedPath}
          onSelect={(path, title) => {
            void selectDocument(path, title);
          }}
          onNew={() => {
            setCreateFolderTarget(null);
            void requestCreate();
          }}
          onRename={(item) => setRenameTarget(item)}
          onDelete={requestDeleteDrawing}
          onDuplicateItem={(item, folder) => {
            void handleDuplicateDrawing(item, folder);
          }}
          onRetry={() => {
            void loadDrawings();
          }}
          open={listPanelOpen}
          rootDirectory="drawings"
          folders={folders}
          onCreateFolder={(folder) => {
            void handleCreateFolder(folder);
          }}
          onNewInFolder={(folder) => {
            setCreateFolderTarget(folder);
            setCreateOpen(true);
          }}
          onRenameFolder={(oldFolder, newFolder) => {
            void handleRenameFolder(oldFolder, newFolder);
          }}
          onDeleteFolder={(folder) => {
            void handleDeleteFolder(folder);
          }}
          onMoveItem={(path, destinationFolder) => {
            void handleMoveDrawing(path, destinationFolder);
          }}
        />
        ) : null}

        <section className={styles.editorPane} aria-label={t("drawings.editorLabel")}>
          <header className={styles.documentHeader}>
            <div className={styles.listToggle}>
              <IconButton
                label={t("drawings.showList")}
                icon={<PanelLeft aria-hidden="true" />}
                size="sm"
                aria-pressed={listPanelOpen}
                onClick={() => setListPanelOpen((value) => !value)}
              />
            </div>
            <div className={styles.documentHeading}>
              <span className={styles.crumb}>{t("drawings.title")}</span>
              <span className={styles.crumbSep} aria-hidden="true">
                /
              </span>
              {activeDocument ? (
                <h2 title={activeDocument.path}>
                  {activeTitle || t("documents.untitled")}
                </h2>
              ) : (
                <span className={styles.crumb}>{t("drawings.selectTitle")}</span>
              )}
            </div>
            {activeDocument ? (
              <div className={styles.documentActions}>
                <DocumentSaveIndicator
                  status={saveStatus}
                  errorKey={saveErrorKey}
                  onReload={handleReload}
                  onOverwrite={handleOverwrite}
                />
                <IconButton
                  label={t("collab.openAction")}
                  icon={<Users aria-hidden="true" />}
                  size="sm"
                  aria-pressed={collab.phase !== "idle"}
                  onClick={() => setCollabOpen(true)}
                />
                <IconButton
                  label={t("drawings.save")}
                  icon={<Save aria-hidden="true" />}
                  size="sm"
                  onClick={handleManualSave}
                  disabled={saveStatus === "saving"}
                />
                <IconButton
                  label={t("drawings.delete")}
                  icon={<Trash2 aria-hidden="true" />}
                  size="sm"
                  tone="danger"
                  onClick={() => setDeleteOpen(true)}
                />
              </div>
            ) : null}
          </header>
          {blockedSwitch && activeDocument ? (
            <div className={styles.switchNotice} role="status">
              <AlertTriangle aria-hidden="true" />
              <span>
                {t(
                  blockedSwitch.errorKey === "contentConflict"
                    ? "documents.switchBlockedConflict"
                    : "documents.switchBlocked",
                  { title: blockedSwitch.title },
                )}
              </span>
            </div>
          ) : null}

          {activeDocument ? (
              <div className={styles.editorBody}>
                {editorLoading ? (
                  <div className={styles.editorState} role="status">
                    <LoaderCircle className={styles.spinner} aria-hidden="true" />
                    <span>{t("drawings.loading")}</span>
                  </div>
                ) : editorError ? (
                  <div className={styles.editorState} role="alert">
                    <AlertTriangle aria-hidden="true" />
                    <strong>{t("drawings.loadError")}</strong>
                    <span>{t(`errors.${editorError}`)}</span>
                    <Button variant="secondary" size="sm" onClick={retryEditor}>
                      {t("common.retry")}
                    </Button>
                  </div>
                ) : editorData ? (
                  <EditorBoundary
                    key={editorNonce}
                    fallback={
                      <div className={styles.editorState} role="alert">
                        <AlertTriangle aria-hidden="true" />
                        <strong>{t("drawings.editorError")}</strong>
                      </div>
                    }
                  >
                    <Suspense
                      fallback={
                        <div className={styles.editorState} role="status">
                          <LoaderCircle className={styles.spinner} aria-hidden="true" />
                          <span>{t("drawings.editorLoading")}</span>
                        </div>
                      }
                    >
                      <DrawingEditor
                        key={editorNonce}
                        documentKey={activeDocument.path}
                        title={
                          activeTitle || activeDocument.title || t("documents.untitled")
                        }
                        initialData={editorData}
                        extras={editorExtras}
                        theme={theme}
                        langCode={language}
                        isCollaborating={collab.phase !== "idle"}
                        onPointerUpdate={collab.onPointerUpdate}
                        onUserFollow={collab.onUserFollow}
                        onDirty={handleEditorDirty}
                        flushRef={editorFlushRef}
                        onChangeContent={handleEditorChange}
                        onApiReady={(api) => {
                          editorApiRef.current = api;
                        }}
                      />
                    </Suspense>
                  </EditorBoundary>
                ) : null}
              </div>
          ) : editorLoading ? (
            <div className={styles.editorState} role="status">
              <LoaderCircle className={styles.spinner} aria-hidden="true" />
              <span>{t("drawings.loading")}</span>
            </div>
          ) : editorError ? (
            <div className={styles.editorState} role="alert">
              <AlertTriangle aria-hidden="true" />
              <strong>{t("drawings.loadError")}</strong>
              <span>{t(`errors.${editorError}`)}</span>
              <Button variant="secondary" size="sm" onClick={retryEditor}>
                {t("common.retry")}
              </Button>
            </div>
          ) : (
            <section className={styles.hero} aria-labelledby="drawings-empty-title">
              <div className={styles.heroGlow} aria-hidden="true" />
              <span className={styles.heroIcon}>
                <Sparkles aria-hidden="true" />
              </span>
              <h2 id="drawings-empty-title">
                {drawings.length === 0
                  ? t("drawings.emptyListTitle")
                  : t("drawings.selectTitle")}
              </h2>
              <p>
                {drawings.length === 0
                  ? t("drawings.emptyListBody")
                  : t("drawings.selectBody")}
              </p>
              <div className={styles.actions}>
                <Button
                  icon={<PenTool aria-hidden="true" />}
                  onClick={() => {
                    void requestCreate();
                  }}
                >
                  {t("drawings.new")}
                </Button>
              </div>
            </section>
          )}
        </section>
      </div>

      <CreateDocumentDialog
        open={createOpen}
        onOpenChange={(next) => {
          setCreateOpen(next);
          if (!next) {
            setCreateFolderTarget(null);
          }
        }}
        title={t("drawings.createTitle")}
        description={t("drawings.createDescription")}
        fieldLabel={t("drawings.titleLabel")}
        placeholder={t("drawings.titlePlaceholder")}
        requiredMessage={t("drawings.titleRequired")}
        submitLabel={t("drawings.createAction")}
        onCreate={handleCreate}
      />
      <RenameDocumentDialog
        open={renameTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setRenameTarget(null);
          }
        }}
        title={t("drawings.renameTitle")}
        description={t("drawings.renameDescription")}
        fieldLabel={t("drawings.titleLabel")}
        placeholder={t("drawings.titlePlaceholder")}
        requiredMessage={t("drawings.titleRequired")}
        submitLabel={t("documents.renameConfirm")}
        initialValue={renameTarget?.title ?? ""}
        onRename={async (newTitle) => {
          if (!renameTarget) {
            return;
          }
          await handleRenameDrawing(renameTarget.path, newTitle);
        }}
      />
      <CollaborationDialog
        open={collabOpen}
        onOpenChange={setCollabOpen}
        collab={collab}
        onOpenSettings={() => {
          setCollabOpen(false);
          onOpenSettings?.();
        }}
      />
      <DeleteDocumentDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("drawings.deleteTitle")}
        description={t("documents.deleteDescription", {
          title: activeTitle || t("documents.untitled"),
        })}
        confirmLabel={t("drawings.deleteConfirm")}
        unsavedChanges={
          saveStatus === "unsaved" || saveStatus === "saving" || saveStatus === "error"
        }
        conflict={saveStatus === "conflict"}
        onConfirm={handleDelete}
      />
      <DeleteDocumentDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next) {
            setPendingDelete(null);
          }
        }}
        title={t("drawings.deleteTitle")}
        description={t("documents.deleteDescription", {
          title: pendingDelete?.title || t("documents.untitled"),
        })}
        confirmLabel={t("drawings.deleteConfirm")}
        onConfirm={handleDeletePending}
      />
      <CloseGuardDialog guard={closeGuard} />
    </main>
  );
});

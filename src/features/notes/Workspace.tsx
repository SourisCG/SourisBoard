import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Check,
  Clipboard,
  Copy,
  FileText,
  FolderGit2,
  LoaderCircle,
  PanelLeft,
  PanelRight,
  PenTool,
  Save,
  Scissors,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import type { VaultSummary } from "@/shared/lib/tauri";
import { isTauri } from "@/shared/lib/tauri";
import { subscribeToDriveEvents } from "@/features/drive/api/drive";
import type { OpenDocumentRequest } from "@/shared/documents/documents";
import {
  noteErrorKey,
  notesApi,
  type Backlink,
  type NoteAnalysis,
  type NoteFile,
  type NoteSummary,
  type SearchHit,
  type TagCount,
} from "@/features/notes/api/notes";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import {
  FloatingContextMenu,
  type ContextMenuItem,
} from "@/shared/ui/ContextMenu";
import { NoteListPanel, type NoteSortMode } from "@/features/notes/components/NoteListPanel";
import { NoteEditor } from "@/features/notes/editor/NoteEditor";
import { NoteSidePanel, type NoteOutlineItem } from "@/features/notes/components/NoteSidePanel";
import { CreateNoteDialog } from "@/features/notes/dialogs/CreateNoteDialog";
import { DeleteNoteDialog } from "@/features/notes/dialogs/DeleteNoteDialog";
import { CloseGuardDialog } from "@/shared/layout/CloseGuardDialog";
import { useCloseGuard } from "@/shared/hooks/useCloseGuard";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { cx } from "@/shared/lib/cx";
import type { DocumentWorkspaceHandle } from "@/features/drawings/DrawingsWorkspace";
import styles from "@/features/notes/Workspace.module.css";

const AUTOSAVE_DELAY = 800;
const SEARCH_DELAY = 200;
const SEARCH_LIMIT = 20;

type SaveStatus = "idle" | "saving" | "saved" | "unsaved" | "error" | "conflict";

function toOutlineItems(
  items: NoteAnalysis["outline"],
): NoteOutlineItem[] {
  return items.map((item, index) => ({
    id: item.id ?? `heading-${index}`,
    text: item.text,
    level: item.level,
  }));
}

function sanitizeTitleFileName(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  return cleaned || "untitled";
}

function notePathForTitle(path: string, title: string): string {
  const folder = path.split(/[\\/]/).slice(0, -1).join("/");
  const filename = `${sanitizeTitleFileName(title)}.md`;
  return folder ? `${folder}/${filename}` : filename;
}

function extractNoteTags(content: string): string[] {
  const tags = new Set<string>();
  const pattern = /(^|\s)#([\p{L}\p{N}_-]+)/gu;
  let match = pattern.exec(content);
  while (match) {
    if (match[2]) {
      tags.add(match[2]);
    }
    match = pattern.exec(content);
  }
  return Array.from(tags);
}

export interface WorkspaceProps {
  vault: VaultSummary;
  active?: boolean;
  onNewNote?: () => void;
  onNewDrawing?: () => void;
  newNoteRequest?: number;
  searchRequest?: number;
  openNoteRequest?: OpenDocumentRequest | null;
  openListRequest?: number;
}

export const Workspace = forwardRef<DocumentWorkspaceHandle, WorkspaceProps>(
  function Workspace(props, ref) {
    if (!isTauri) {
      return <BrowserWorkspace {...props} />;
    }
    return (
      <NotesWorkspace
        key={`${props.vault.id}:${props.vault.path}`}
        ref={ref}
        {...props}
      />
    );
  },
);

function BrowserWorkspace({ vault, onNewNote, onNewDrawing }: WorkspaceProps) {
  const { t } = useTranslation();

  return (
    <main className={styles.workspace}>
      <header className={styles.browserHeader}>
        <div className={styles.browserHeading}>
          <h1>{vault.name}</h1>
          <p>{vault.path}</p>
        </div>
        <span className={styles.localBadge}>
          <FolderGit2 aria-hidden="true" />
          {t("vault.gitFriendly")}
        </span>
      </header>

      <section className={styles.hero} aria-labelledby="empty-title">
        <div className={styles.heroGlow} aria-hidden="true" />
        <span className={styles.heroIcon}>
          <Sparkles aria-hidden="true" />
        </span>
        <h2 id="empty-title">{t("vault.emptyTitle")}</h2>
        <p>{t("vault.emptyBody")}</p>
        <div className={styles.actions}>
          <Button
            icon={<FileText aria-hidden="true" />}
            onClick={onNewNote}
            disabled={!onNewNote}
          >
            {t("vault.newNote")}
          </Button>
          <Button
            variant="secondary"
            icon={<PenTool aria-hidden="true" />}
            onClick={onNewDrawing}
            disabled={!onNewDrawing}
          >
            {t("vault.newDrawing")}
          </Button>
        </div>
        <p className={styles.browserNotice} role="status">
          {t("errors.notTauri")}
        </p>
      </section>

      <footer className={styles.footer}>
        <span>{t("vault.gitHint")}</span>
      </footer>
    </main>
  );
}

const NotesWorkspace = forwardRef<DocumentWorkspaceHandle, WorkspaceProps>(
  function NotesWorkspace(
    {
      vault,
      active = true,
      newNoteRequest,
      searchRequest,
      openNoteRequest,
      openListRequest,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const searchInputRef = useRef<HTMLInputElement | null>(null);
    const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
    const activeNoteRef = useRef<NoteFile | null>(null);
    const activeTitleRef = useRef("");
    const draftRef = useRef("");
    const savedContentRef = useRef("");
    const savedHashRef = useRef<string | null>(null);
    const dirtyRef = useRef(false);
    const saveTimerRef = useRef<number | null>(null);
    const savePromiseRef = useRef<Promise<boolean> | null>(null);
    const enqueueSaveRef = useRef<(force: boolean) => Promise<boolean>>(
      async () => true,
    );
    const lastSaveErrorRef = useRef<unknown>(null);
    const deletingRef = useRef(false);
    const loadTokenRef = useRef(0);
    const analysisTokenRef = useRef(0);
    const lastBacklinksPathRef = useRef<string | null>(null);

    const [notes, setNotes] = useState<NoteSummary[]>([]);
    const [folders, setFolders] = useState<string[]>([]);
    const [notesLoading, setNotesLoading] = useState(true);
    const [notesError, setNotesError] = useState<string | null>(null);
    const [selectedPath, setSelectedPath] = useState<string | null>(null);
    const [activeNote, setActiveNote] = useState<NoteFile | null>(null);
    const [activeTitle, setActiveTitle] = useState("");
    const [noteLoading, setNoteLoading] = useState(false);
    const [noteError, setNoteError] = useState<string | null>(null);
    const [editorNonce, setEditorNonce] = useState(0);
    const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
    const [saveErrorKey, setSaveErrorKey] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const [searchResults, setSearchResults] = useState<SearchHit[] | null>(null);
    const [searchLoading, setSearchLoading] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [backlinks, setBacklinks] = useState<Backlink[]>([]);
    const [backlinksLoading, setBacklinksLoading] = useState(false);
    const [backlinksError, setBacklinksError] = useState<string | null>(null);
    const [backlinksNonce, setBacklinksNonce] = useState(0);
    const [tags, setTags] = useState<TagCount[]>([]);
    const [tagsLoading, setTagsLoading] = useState(true);
    const [tagsError, setTagsError] = useState<string | null>(null);
    const [createOpen, setCreateOpen] = useState(false);
    const [createFolder, setCreateFolder] = useState<string | null>(null);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [pendingDelete, setPendingDelete] = useState<{
      path: string;
      title: string;
    } | null>(null);
    const isNarrow = useMediaQuery("(max-width: 1100px)");
    const isMobile = useMediaQuery("(max-width: 900px)");
    const [listPanelOpen, setListPanelOpen] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [titleContextMenu, setTitleContextMenu] = useState<{
      x: number;
      y: number;
      start: number;
      end: number;
    } | null>(null);
    const [backlinksOpen, setBacklinksOpen] = useState(false);
    const [blockedSwitch, setBlockedSwitch] = useState<{
      title: string;
      errorKey: string | null;
    } | null>(null);
    const [sortMode, setSortMode] = useState<NoteSortMode>("recent");
    const [favoritePaths, setFavoritePaths] = useState<string[]>([]);
    const [outline, setOutline] = useState<NoteOutlineItem[]>([]);
    const [wordCount, setWordCount] = useState(0);
    const [charCount, setCharCount] = useState(0);
    const [noteTags, setNoteTags] = useState<string[]>([]);
    const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
    const [pageWidthMode, setPageWidthMode] = useState<"page" | "wide">(() => {
      try {
        return localStorage.getItem("sourisboard:notesPageWidth") === "wide"
          ? "wide"
          : "page";
      } catch {
        return "page";
      }
    });

    const togglePageWidth = useCallback(() => {
      setPageWidthMode((current) => {
        const next = current === "page" ? "wide" : "page";
        try {
          localStorage.setItem("sourisboard:notesPageWidth", next);
        } catch {
          // Ignore storage errors in restricted environments.
        }
        return next;
      });
    }, []);

    useEffect(() => {
      if (isNarrow) {
        setBacklinksOpen(false);
      }
    }, [isNarrow]);

    useEffect(() => {
      setTitleDraft(activeTitle);
    }, [activeTitle, activeNote?.path]);

    useEffect(() => {
      const resize = () => {
        const el = titleInputRef.current;
        if (!el) {
          return;
        }
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
      };
      resize();
      window.addEventListener("resize", resize);
      return () => window.removeEventListener("resize", resize);
    }, [titleDraft, activeNote?.path, pageWidthMode]);

    const analysisTimerRef = useRef<number | null>(null);

    const clearSaveTimer = useCallback(() => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    }, []);

    const clearAnalysisTimer = useCallback(() => {
      if (analysisTimerRef.current !== null) {
        window.clearTimeout(analysisTimerRef.current);
        analysisTimerRef.current = null;
      }
    }, []);

    const loadNotes = useCallback(async (options?: { background?: boolean }) => {
      if (!options?.background) {
        setNotesLoading(true);
      }
      setNotesError(null);
      try {
        const list = await notesApi.listNotes();
        setNotes(list);
      } catch (cause) {
        const key = noteErrorKey(cause);
        setNotesError(key === "notTauri" ? null : key);
      } finally {
        if (!options?.background) {
          setNotesLoading(false);
        }
      }
    }, []);

    const loadFolders = useCallback(async () => {
      try {
        const list = await notesApi.listFolders();
        setFolders(list);
      } catch (cause) {
        const key = noteErrorKey(cause);
        if (key !== "notTauri") {
          setFolders([]);
        }
      }
    }, []);

    const refreshTags = useCallback(async (options?: { background?: boolean }) => {
      if (!options?.background) {
        setTagsLoading(true);
      }
      setTagsError(null);
      try {
        const list = await notesApi.getTags();
        setTags(list);
      } catch (cause) {
        const key = noteErrorKey(cause);
        setTagsError(key === "notTauri" ? null : key);
      } finally {
        if (!options?.background) {
          setTagsLoading(false);
        }
      }
    }, []);

    const loadFavorites = useCallback(async () => {
      try {
        const list = await notesApi.listFavorites();
        setFavoritePaths(list);
      } catch (cause) {
        const key = noteErrorKey(cause);
        if (key !== "notTauri") {
          setFavoritePaths([]);
        }
      }
    }, []);

    useEffect(() => {
      void loadNotes();
      void refreshTags();
      void loadFavorites();
      void loadFolders();
    }, [loadNotes, refreshTags, loadFavorites, loadFolders]);

    useEffect(() => {
      if (!isTauri) {
        return;
      }
      let unlisten: (() => void) | undefined;
      let disposed = false;
      void import("@tauri-apps/api/event")
        .then(({ listen }) =>
          listen("vault://changed", () => {
            void loadNotes({ background: true });
            void refreshTags({ background: true });
            void loadFavorites();
            void loadFolders();
          }),
        )
        .then((stop) => {
          if (disposed) {
            stop();
          } else {
            unlisten = stop;
          }
        })
        .catch(() => undefined);
      return () => {
        disposed = true;
        unlisten?.();
      };
    }, [loadNotes, refreshTags, loadFavorites, loadFolders]);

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
            void loadNotes({ background: true });
            void refreshTags({ background: true });
            void loadFavorites();
            void loadFolders();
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
    }, [loadNotes, refreshTags, loadFavorites, loadFolders]);

    useEffect(() => {
      if (!selectedPath) {
        lastBacklinksPathRef.current = null;
        setBacklinks([]);
        setBacklinksError(null);
        setBacklinksLoading(false);
        return;
      }
      let cancelled = false;
      const isNoteSwitch = selectedPath !== lastBacklinksPathRef.current;
      lastBacklinksPathRef.current = selectedPath;
      if (isNoteSwitch) {
        setBacklinksLoading(true);
      }
      setBacklinksError(null);
      void notesApi
        .getBacklinks(selectedPath)
        .then((list) => {
          if (!cancelled) {
            setBacklinks(list);
          }
        })
        .catch((cause: unknown) => {
          if (!cancelled) {
            setBacklinksError(noteErrorKey(cause));
          }
        })
        .finally(() => {
          if (!cancelled && isNoteSwitch) {
            setBacklinksLoading(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }, [selectedPath, backlinksNonce]);

    useEffect(() => {
      const trimmed = query.trim();
      if (trimmed.length < 2) {
        setSearchResults(null);
        setSearchLoading(false);
        setSearchError(null);
        return;
      }

      let cancelled = false;
      setSearchResults(null);
      setSearchLoading(true);
      setSearchError(null);

      const timer = window.setTimeout(() => {
        void notesApi
          .searchNotes(trimmed, SEARCH_LIMIT)
          .then((hits) => {
            if (!cancelled) {
              setSearchResults(hits);
            }
          })
          .catch((cause: unknown) => {
            if (!cancelled) {
              setSearchError(noteErrorKey(cause));
            }
          })
          .finally(() => {
            if (!cancelled) {
              setSearchLoading(false);
            }
          });
      }, SEARCH_DELAY);

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }, [query]);

    const analyzeContent = useCallback((content: string) => {
      const token = ++analysisTokenRef.current;
      void notesApi
        .analyzeNote(content)
        .then((analysis) => {
          if (token !== analysisTokenRef.current) {
            return;
          }
          setOutline(toOutlineItems(analysis.outline));
          setWordCount(analysis.wordCount);
          setNoteTags(extractNoteTags(content));
        })
        .catch(() => undefined);
    }, []);

    const scheduleAnalyzeContent = useCallback(
      (content: string) => {
        clearAnalysisTimer();
        analysisTimerRef.current = window.setTimeout(() => {
          analysisTimerRef.current = null;
          setCharCount(content.length);
          analyzeContent(content);
        }, 300);
      },
      [analyzeContent, clearAnalysisTimer],
    );

    useEffect(() => {
      return () => {
        clearAnalysisTimer();
      };
    }, [clearAnalysisTimer]);

    const applyNote = useCallback(
      (note: NoteFile, title?: string, options?: { remount?: boolean }) => {
        clearSaveTimer();
        clearAnalysisTimer();
        loadTokenRef.current += 1;
        const resolvedTitle =
          note.title?.trim() ||
          title?.trim() ||
          activeTitleRef.current ||
          t("notes.untitled");
        activeNoteRef.current = note;
        activeTitleRef.current = resolvedTitle;
        draftRef.current = note.content;
        savedContentRef.current = note.content;
        savedHashRef.current = note.hash;
        dirtyRef.current = false;
        lastSaveErrorRef.current = null;
        setActiveNote(note);
        setActiveTitle(resolvedTitle);
        setSelectedPath(note.path);
        setNoteLoading(false);
        setNoteError(null);
        setSaveStatus("saved");
        setSaveErrorKey(null);
        setBlockedSwitch(null);
        setOutline([]);
        setWordCount(0);
        setCharCount(note.content.length);
        analyzeContent(note.content);
        if (options?.remount) {
          setEditorNonce((value) => value + 1);
        }
      },
      [analyzeContent, clearAnalysisTimer, clearSaveTimer, t],
    );

    const runSave = useCallback(
      async (force: boolean): Promise<boolean> => {
        const note = activeNoteRef.current;
        if (!note) {
          return true;
        }
        const content = draftRef.current;
        const expectedHash = force ? null : savedHashRef.current;

        setSaveStatus("saving");
        setSaveErrorKey(null);

        try {
          const result = await notesApi.saveNote(note.path, content, expectedHash);
          if (activeNoteRef.current?.path !== note.path) {
            return true;
          }

          lastSaveErrorRef.current = null;
          savedContentRef.current = content;
          savedHashRef.current = result.hash;
          setNotes((current) =>
            current.map((item) =>
              item.path === note.path ? { ...item, mtime: result.mtime } : item,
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
          void refreshTags({ background: true });
          setBacklinksNonce((value) => value + 1);
          return true;
        } catch (cause) {
          lastSaveErrorRef.current = cause;
          const key = noteErrorKey(cause);
          if (activeNoteRef.current?.path === note.path) {
            setSaveErrorKey(key);
            setSaveStatus(key === "contentConflict" ? "conflict" : "error");
          }
          return false;
        }
      },
      [clearSaveTimer, refreshTags],
    );

    const enqueueSave = useCallback(
      async (force: boolean): Promise<boolean> => {
        clearSaveTimer();
        const path = activeNoteRef.current?.path;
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

        if (activeNoteRef.current?.path !== path || deletingRef.current) {
          return true;
        }

        let shouldForce = force;
        while (
          activeNoteRef.current?.path === path &&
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

    useImperativeHandle(
      ref,
      () => ({
        flush: () => enqueueSave(false),
        toggleListPanel: () => setListPanelOpen((value) => !value),
        openListPanel: () => setListPanelOpen(true),
      }),
      [enqueueSave],
    );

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

    const closeGuard = useCloseGuard({
      hasUnsavedWork: () =>
        dirtyRef.current || savePromiseRef.current !== null,
      flush: () => enqueueSave(false),
      getErrorKey: () =>
        lastSaveErrorRef.current
          ? noteErrorKey(lastSaveErrorRef.current)
          : saveErrorKey,
    });

    const handleEditorChange = useCallback(
      (markdown: string) => {
        draftRef.current = markdown;
        const dirty = markdown !== savedContentRef.current;
        dirtyRef.current = dirty;
        scheduleAnalyzeContent(markdown);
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
      [clearSaveTimer, scheduleAnalyzeContent, scheduleAutosaveIfDirty],
    );

    const selectNote = useCallback(
      async (path: string, title: string) => {
        if (isMobile) {
          setListPanelOpen(false);
        }
        if (activeNoteRef.current?.path === path) {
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
                    ? noteErrorKey(lastSaveErrorRef.current)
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
                ? noteErrorKey(lastSaveErrorRef.current)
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
        setActiveNote(null);
        activeNoteRef.current = null;
        setNoteLoading(true);
        setNoteError(null);
        setSaveStatus("idle");
        setSaveErrorKey(null);

        try {
          const note = await notesApi.readNote(path);
          if (token !== loadTokenRef.current) {
            return;
          }
          applyNote(note, title);
        } catch (cause) {
          if (token === loadTokenRef.current) {
            setNoteError(noteErrorKey(cause));
            setNoteLoading(false);
          }
        }
      },
      [applyNote, enqueueSave, isMobile, saveErrorKey, saveStatus],
    );

    const openWikilinkTarget = useCallback(
      (rawTarget: string) => {
        const needle = rawTarget.trim().toLowerCase();
        if (!needle) {
          return;
        }
        const normalizedNeedle = needle.replace(/\.md$/, "");
        const match = notes.find((note) => {
          const titleLower = note.title.trim().toLowerCase();
          const pathLower = note.path.toLowerCase();
          const stemLower = (pathLower.split("/").pop() ?? "").replace(/\.md$/, "");
          return (
            titleLower === needle ||
            stemLower === normalizedNeedle ||
            pathLower === needle ||
            pathLower.replace(/\.md$/, "") === normalizedNeedle
          );
        });
        if (match) {
          void selectNote(match.path, match.title);
        }
      },
      [notes, selectNote],
    );

    const requestCreate = useCallback(
      async (folder?: string | null) => {
        if (dirtyRef.current || savePromiseRef.current) {
          const saved = await enqueueSave(false);
          if (!saved) {
            return;
          }
        }
        setCreateFolder(folder ?? null);
        setCreateOpen(true);
      },
      [enqueueSave],
    );

    const handledOpenRequestRef = useRef(0);
    useEffect(() => {
      if (!openNoteRequest || openNoteRequest.nonce === handledOpenRequestRef.current) {
        return;
      }
      handledOpenRequestRef.current = openNoteRequest.nonce;
      void selectNote(openNoteRequest.path, openNoteRequest.title);
    }, [openNoteRequest, selectNote]);

    const handleCreate = useCallback(
      async (title: string, folder: string | null) => {
        const created = await notesApi.createNote(folder, title);
        const resolvedTitle = created.title?.trim() || title;
        const summary: NoteSummary = {
          path: created.path,
          title: resolvedTitle,
          mtime: created.mtime,
        };
        setNotes((current) =>
          [...current.filter((item) => item.path !== summary.path), summary].sort(
            (left, right) => left.path.localeCompare(right.path),
          ),
        );
        applyNote(created, resolvedTitle);
        if (isMobile) {
          setListPanelOpen(false);
        }
        void refreshTags({ background: true });
      },
      [applyNote, isMobile, refreshTags],
    );

    const toggleFavorite = useCallback(
      async (path: string, favorite: boolean) => {
        setFavoritePaths((current) =>
          favorite
            ? Array.from(new Set([...current, path]))
            : current.filter((item) => item !== path),
        );
        try {
          const result = await notesApi.toggleFavorite(path);
          setFavoritePaths((current) =>
            result
              ? Array.from(new Set([...current, path]))
              : current.filter((item) => item !== path),
          );
        } catch {
          void loadFavorites();
        }
      },
      [loadFavorites],
    );

    const renameNoteFile = useCallback(
      async (oldPath: string, newPath: string) => {
        if (oldPath === newPath) {
          return;
        }
        if (activeNoteRef.current?.path === oldPath) {
          const saved = await enqueueSave(false);
          if (!saved) {
            return;
          }
        }
        try {
          const renamed = await notesApi.renameNote(oldPath, newPath);
          const resolvedTitle = renamed.title?.trim() || t("notes.untitled");
          const summary: NoteSummary = {
            path: renamed.path,
            title: resolvedTitle,
            mtime: renamed.mtime,
          };
          setNotes((current) =>
            current
              .filter(
                (item) =>
                  item.path !== oldPath && item.path !== renamed.path,
              )
              .concat(summary)
              .sort((left, right) => left.path.localeCompare(right.path)),
          );
          setFavoritePaths((current) => {
            if (!current.includes(oldPath)) {
              return current;
            }
            return Array.from(
              new Set(
                current.map((item) =>
                  item === oldPath ? renamed.path : item,
                ),
              ),
            );
          });
          if (activeNoteRef.current?.path === oldPath) {
            applyNote(renamed, resolvedTitle);
          } else if (selectedPath === oldPath) {
            activeTitleRef.current = resolvedTitle;
            setActiveTitle(resolvedTitle);
            setSelectedPath(renamed.path);
          }
          setNotesError(null);
          void refreshTags({ background: true });
        } catch (cause) {
          setNotesError(noteErrorKey(cause));
        }
      },
      [applyNote, enqueueSave, refreshTags, selectedPath, t],
    );

    const commitTitle = useCallback(() => {
      const note = activeNoteRef.current;
      if (!note) {
        return;
      }
      const next = titleDraft.trim();
      const current = activeTitleRef.current.trim();
      if (!next) {
        setTitleDraft(activeTitleRef.current);
        return;
      }
      if (next === current) {
        return;
      }
      const newPath = notePathForTitle(note.path, next);
      if (newPath === note.path) {
        return;
      }
      void renameNoteFile(note.path, newPath);
    }, [renameNoteFile, titleDraft]);

    const closeTitleContextMenu = useCallback(() => {
      setTitleContextMenu(null);
    }, []);

    const handleTitleContextMenu = useCallback(
      (event: ReactMouseEvent<HTMLTextAreaElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const input = titleInputRef.current;
        const start = input?.selectionStart ?? 0;
        const end = input?.selectionEnd ?? titleDraft.length;
        setTitleContextMenu({
          x: event.clientX,
          y: event.clientY,
          start,
          end,
        });
      },
      [titleDraft.length],
    );

    const copyTitleSelection = useCallback(() => {
      const start = titleContextMenu?.start ?? 0;
      const end = titleContextMenu?.end ?? titleDraft.length;
      const selected = start !== end ? titleDraft.slice(start, end) : titleDraft;
      if (!selected) {
        return;
      }
      void navigator.clipboard?.writeText(selected).catch(() => {});
    }, [titleContextMenu, titleDraft]);

    const cutTitleSelection = useCallback(() => {
      const start = titleContextMenu?.start ?? 0;
      const end = titleContextMenu?.end ?? titleDraft.length;
      const hasRange = start !== end;
      const selected = hasRange ? titleDraft.slice(start, end) : titleDraft;
      if (selected) {
        void navigator.clipboard?.writeText(selected).catch(() => {});
      }
      const nextValue = hasRange
        ? `${titleDraft.slice(0, start)}${titleDraft.slice(end)}`
        : "";
      const nextCaret = hasRange ? start : 0;
      setTitleDraft(nextValue);
      queueMicrotask(() => {
        const input = titleInputRef.current;
        if (!input) {
          return;
        }
        input.focus();
        input.setSelectionRange(nextCaret, nextCaret);
      });
    }, [titleContextMenu, titleDraft]);

    const pasteIntoTitle = useCallback(() => {
      const start = titleContextMenu?.start ?? titleDraft.length;
      const end = titleContextMenu?.end ?? titleDraft.length;
      void navigator.clipboard
        ?.readText()
        .then((text) => {
          if (!text) {
            return;
          }
          const sanitized = text.replace(/[\r\n]+/g, " ");
          const nextValue = `${titleDraft.slice(0, start)}${sanitized}${titleDraft.slice(end)}`;
          const nextCaret = start + sanitized.length;
          setTitleDraft(nextValue);
          queueMicrotask(() => {
            const input = titleInputRef.current;
            if (!input) {
              return;
            }
            input.focus();
            input.setSelectionRange(nextCaret, nextCaret);
          });
        })
        .catch(() => {});
    }, [titleContextMenu, titleDraft]);

    const titleContextMenuItems: ContextMenuItem[] = [
      {
        id: "copy",
        label: t("common.copy"),
        icon: <Copy aria-hidden="true" />,
        onSelect: copyTitleSelection,
      },
      {
        id: "cut",
        label: t("notes.contextCut"),
        icon: <Scissors aria-hidden="true" />,
        onSelect: cutTitleSelection,
      },
      {
        id: "paste",
        label: t("notes.contextPaste"),
        icon: <Clipboard aria-hidden="true" />,
        onSelect: pasteIntoTitle,
      },
    ];

    const moveNote = useCallback(
      (path: string, destinationFolder: string) => {
        const base = path.split(/[\\/]/).filter(Boolean).at(-1);
        if (!base) {
          return;
        }
        const cleaned = destinationFolder.trim().replace(/^\/+|\/+$/g, "");
        const targetFolder = cleaned || "notes";
        const newPath = `${targetFolder}/${base}`;
        void renameNoteFile(path, newPath);
      },
      [renameNoteFile],
    );

    const handleCreateFolder = useCallback(
      async (folder: string | null) => {
        try {
          await notesApi.createNoteFolder(folder);
        } catch {
          // The list refresh below keeps the panel consistent.
        }
        await loadNotes({ background: true });
        await loadFolders();
        void refreshTags({ background: true });
      },
      [loadFolders, loadNotes, refreshTags],
    );

    const handleRenameFolder = useCallback(
      async (oldFolder: string, newFolder: string) => {
        if (oldFolder === newFolder) {
          return;
        }
        try {
          await notesApi.renameFolder(oldFolder, newFolder);
        } catch (cause) {
          setNotesError(noteErrorKey(cause));
        }
        await loadNotes({ background: true });
        await loadFolders();
        await loadFavorites();
        void refreshTags({ background: true });
      },
      [loadFavorites, loadFolders, loadNotes, refreshTags],
    );

    const handleDeleteFolder = useCallback(
      async (folder: string) => {
        try {
          await notesApi.deleteFolder(folder);
        } catch (cause) {
          setNotesError(noteErrorKey(cause));
        }
        await loadNotes({ background: true });
        await loadFolders();
        await loadFavorites();
        void refreshTags({ background: true });
      },
      [loadFavorites, loadFolders, loadNotes, refreshTags],
    );

    const scrollToHeading = useCallback(
      (item: NoteOutlineItem) => {
        const container = document.querySelector<HTMLElement>(
          `[aria-label="${t("notes.editorLabel")}"] [contenteditable="true"]`,
        );
        if (!container) {
          return;
        }
        const headings = Array.from(
          container.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"),
        );
        const target = headings.find(
          (heading) => heading.textContent?.trim() === item.text.trim(),
        );
        target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
      },
      [t],
    );

    const handleDuplicateNote = useCallback(
      async (path: string, title: string, destinationFolder?: string) => {
        if (activeNoteRef.current?.path === path) {
          const saved = await enqueueSave(false);
          if (!saved) {
            return;
          }
        }
        try {
          const source = await notesApi.readNote(path);
          const itemFolder = path.split("/").slice(0, -1).join("/");
          const targetFolder = destinationFolder ?? itemFolder;
          const created = await notesApi.createNote(
            targetFolder || null,
            title,
          );
          await notesApi.saveNote(created.path, source.content, created.hash);
          await loadNotes({ background: true });
          void refreshTags({ background: true });
        } catch (cause) {
          setNotesError(noteErrorKey(cause));
        }
      },
      [enqueueSave, loadNotes, refreshTags],
    );

    const handleDelete = useCallback(async () => {
      const note = activeNoteRef.current;
      if (!note) {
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
      if (activeNoteRef.current?.path !== note.path) {
        return;
      }

      deletingRef.current = true;
      try {
        await notesApi.deleteNote(note.path);
      } finally {
        deletingRef.current = false;
      }

      loadTokenRef.current += 1;
      dirtyRef.current = false;
      lastSaveErrorRef.current = null;
      activeNoteRef.current = null;
      savedHashRef.current = null;
      savedContentRef.current = "";
      draftRef.current = "";
      activeTitleRef.current = "";
      setNotes((current) => current.filter((item) => item.path !== note.path));
      setActiveNote(null);
      setActiveTitle("");
      setSelectedPath(null);
      setSaveStatus("idle");
      setSaveErrorKey(null);
      setBlockedSwitch(null);
      setBacklinksNonce((value) => value + 1);
      void refreshTags({ background: true });
    }, [enqueueSave, refreshTags, saveStatus]);

    const requestDeleteNote = useCallback(
      (path: string, title: string) => {
        if (activeNoteRef.current?.path === path) {
          setDeleteOpen(true);
          return;
        }
        setPendingDelete({ path, title });
      },
      [],
    );

    const handleDeletePending = useCallback(async () => {
      if (!pendingDelete) {
        return;
      }
      await notesApi.deleteNote(pendingDelete.path);
      setNotes((current) =>
        current.filter((item) => item.path !== pendingDelete.path),
      );
      setPendingDelete(null);
      void refreshTags({ background: true });
    }, [pendingDelete, refreshTags]);

    const handleManualSave = useCallback(() => {
      void enqueueSave(false);
    }, [enqueueSave]);

    const handleOverwrite = useCallback(() => {
      void enqueueSave(true);
    }, [enqueueSave]);

    const handleReload = useCallback(async () => {
      const note = activeNoteRef.current;
      if (!note) {
        return;
      }
      clearSaveTimer();
      const token = ++loadTokenRef.current;
      setNoteLoading(true);
      try {
        const fresh = await notesApi.readNote(note.path);
        if (token !== loadTokenRef.current) {
          return;
        }
        applyNote(fresh, undefined, { remount: true });
      } catch (cause) {
        if (token === loadTokenRef.current) {
          setNoteError(noteErrorKey(cause));
        }
      } finally {
        if (token === loadTokenRef.current) {
          setNoteLoading(false);
        }
      }
    }, [applyNote, clearSaveTimer]);

    const focusSearch = useCallback(() => {
      setListPanelOpen(true);
      const input = searchInputRef.current;
      if (input) {
        input.focus();
        input.select();
      }
    }, []);

    const previousNewRequest = useRef(newNoteRequest ?? 0);
    useEffect(() => {
      const next = newNoteRequest ?? 0;
      if (next !== previousNewRequest.current) {
        previousNewRequest.current = next;
        void requestCreate();
      }
    }, [newNoteRequest, requestCreate]);

    const previousSearchRequest = useRef(searchRequest ?? 0);
    useEffect(() => {
      const next = searchRequest ?? 0;
      if (next !== previousSearchRequest.current) {
        previousSearchRequest.current = next;
        focusSearch();
      }
    }, [searchRequest, focusSearch]);

    const previousOpenListRequest = useRef(0);
    useEffect(() => {
      const next = openListRequest ?? 0;
      if (next > 0 && next !== previousOpenListRequest.current) {
        previousOpenListRequest.current = next;
        setListPanelOpen(true);
      }
    }, [openListRequest]);

    useEffect(() => {
      if (!active) {
        return;
      }
      const onKeyDown = (event: KeyboardEvent) => {
        const modifier = event.metaKey || event.ctrlKey;
        if (!modifier || event.altKey) {
          return;
        }
        const key = event.key.toLowerCase();
        if (key === "s") {
          event.preventDefault();
          void enqueueSave(false);
        } else if (key === "n") {
          event.preventDefault();
          void requestCreate();
        } else if (key === "p") {
          event.preventDefault();
          focusSearch();
        }
      };

      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [active, enqueueSave, focusSearch, requestCreate]);

    const retryTags = useCallback(() => {
      void refreshTags();
    }, [refreshTags]);

    const retryBacklinks = useCallback(() => {
      setBacklinksNonce((value) => value + 1);
    }, []);

    const activeFolder = activeNote
      ? activeNote.path.split(/[\\/]/).slice(0, -1).join(" / ")
      : "";
    const readingMinutes = Math.max(1, Math.ceil(wordCount / 200));

    const editorSuggestions = useMemo(
      () => ({
        wikilinks: activeNote
          ? notes
              .filter((note) => note.path !== activeNote.path)
              .map((note) => note.title)
          : [],
        tags: tags.map((tag) => tag.tag),
      }),
      [activeNote, notes, tags],
    );

    return (
      <main className={styles.workspace}>
        <h1 className="srOnly">{vault.name}</h1>
        <div className={styles.body}>
          <button
            type="button"
            className={cx(styles.backdrop, listPanelOpen && styles.backdropVisible)}
            aria-label={t("notes.closeList")}
            tabIndex={listPanelOpen ? 0 : -1}
            onClick={() => setListPanelOpen(false)}
          />
          {listPanelOpen ? (
          <NoteListPanel
            active={active}
            notes={notes}
            loading={notesLoading}
            errorKey={notesError}
            selectedPath={selectedPath}
            query={query}
            onQueryChange={setQuery}
            searchResults={searchResults}
            searchLoading={searchLoading}
            searchErrorKey={searchError}
            onSelectNote={(path, title) => {
              void selectNote(path, title);
            }}
            onNewNote={() => {
              void requestCreate();
            }}
            onRetry={() => {
              void loadNotes();
            }}
            onClearSearch={() => setQuery("")}
            searchInputRef={searchInputRef}
            open={listPanelOpen}
            onDeleteNote={requestDeleteNote}
            sortMode={sortMode}
            onSortChange={setSortMode}
            favoritePaths={favoritePaths}
            onToggleFavorite={(path, favorite) => {
              void toggleFavorite(path, favorite);
            }}
            onRenameNote={(oldPath, newPath) => {
              void renameNoteFile(oldPath, newPath);
            }}
            onMoveNote={moveNote}
            onDuplicateNote={(path, title, folder) => {
              void handleDuplicateNote(path, title, folder);
            }}
            onCreateFolder={(folder) => {
              void handleCreateFolder(folder);
            }}
            folders={folders}
            onNewNoteInFolder={(folder) => {
              void requestCreate(folder);
            }}
            onRenameFolder={(oldFolder, newFolder) => {
              void handleRenameFolder(oldFolder, newFolder);
            }}
            onDeleteFolder={(folder) => {
              void handleDeleteFolder(folder);
            }}
          />
          ) : null}

          <section className={styles.editorPane} aria-label={t("notes.editorLabel")}>
            <header className={styles.noteHeader}>
              <div className={styles.listToggle}>
                <IconButton
                  label={t("notes.showList")}
                  icon={<PanelLeft aria-hidden="true" />}
                  size="sm"
                  aria-pressed={listPanelOpen}
                  onClick={() => setListPanelOpen((value) => !value)}
                />
              </div>
              <div className={styles.noteHeading}>
                <span className={styles.crumb}>{t("notes.title")}</span>
                <span className={styles.crumbSep} aria-hidden="true">
                  /
                </span>
                {activeNote ? (
                  <h2 title={activeNote.path}>
                    {activeTitle || t("notes.untitled")}
                  </h2>
                ) : (
                  <span className={styles.crumb}>{t("notes.selectTitle")}</span>
                )}
              </div>
              {activeNote ? (
                <div className={styles.noteActions}>
                  <SaveIndicator
                    status={saveStatus}
                    errorKey={saveErrorKey}
                    onReload={() => {
                      void handleReload();
                    }}
                    onOverwrite={handleOverwrite}
                  />
                  <IconButton
                    label={
                      favoritePaths.includes(activeNote.path)
                        ? t("notes.favoriteRemove", { title: activeTitle })
                        : t("notes.favoriteAdd", { title: activeTitle })
                    }
                    icon={<Star aria-hidden="true" />}
                    size="sm"
                    aria-pressed={favoritePaths.includes(activeNote.path)}
                    onClick={() => {
                      void toggleFavorite(
                        activeNote.path,
                        !favoritePaths.includes(activeNote.path),
                      );
                    }}
                  />
                  <IconButton
                    label={t("notes.save")}
                    icon={<Save aria-hidden="true" />}
                    size="sm"
                    onClick={handleManualSave}
                    disabled={saveStatus === "saving"}
                  />
                  <IconButton
                    label={t("notes.backlinksToggle")}
                    icon={<PanelRight aria-hidden="true" />}
                    size="sm"
                    aria-pressed={backlinksOpen}
                    onClick={() => setBacklinksOpen((value) => !value)}
                  />
                  <IconButton
                    label={t("notes.delete")}
                    icon={<Trash2 aria-hidden="true" />}
                    size="sm"
                    tone="danger"
                    onClick={() => setDeleteOpen(true)}
                  />
                </div>
              ) : null}
            </header>
            {blockedSwitch && activeNote ? (
              <div className={styles.switchNotice} role="status">
                <AlertTriangle aria-hidden="true" />
                <span>
                  {t(
                    blockedSwitch.errorKey === "contentConflict"
                      ? "notes.switchBlockedConflict"
                      : "notes.switchBlocked",
                    { title: blockedSwitch.title },
                  )}
                </span>
              </div>
            ) : null}
            {activeNote ? (
              <>
                <div ref={setToolbarHost} className={styles.docsToolbarBand} />
                <div className={styles.contentRow}>
                  <div className={styles.editorScroll}>
                    <div className={styles.editorContainer}>
                      <div
                        className={cx(
                          styles.documentPage,
                          pageWidthMode === "wide" && styles.documentPageWide,
                        )}
                      >
                        <textarea
                          ref={titleInputRef}
                          rows={1}
                          className={styles.pageTitle}
                          value={titleDraft}
                          aria-label={t("notes.pageTitleLabel")}
                          placeholder={t("notes.untitled")}
                          spellCheck={false}
                          onChange={(event) =>
                            setTitleDraft(event.target.value.replace(/[\r\n]+/g, " "))
                          }
                          onContextMenu={handleTitleContextMenu}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              commitTitle();
                            }
                          }}
                          onBlur={() => {
                            if (!titleContextMenu) {
                              commitTitle();
                            }
                          }}
                        />
                        <div className={styles.metaStrip}>
                          {activeFolder ? (
                            <span className={styles.folderBadge}>
                              {t("notes.pageFolderLabel")}: {activeFolder}
                            </span>
                          ) : null}
                          {noteTags.map((tag) => (
                            <span key={tag} className={styles.tagPill}>
                              #{tag}
                            </span>
                          ))}
                          <span className={styles.metaCount}>
                            {t("notes.wordCount", { count: wordCount })}
                            <span aria-hidden="true"> · </span>
                            {t("notes.readingTime", { count: readingMinutes })}
                          </span>
                        </div>
                        <NoteEditor
                          key={editorNonce}
                          documentKey={activeNote.path}
                          defaultValue={activeNote.content}
                          value={activeNote.content}
                          label={t("notes.editorLabel")}
                          onChange={handleEditorChange}
                          wordCount={wordCount}
                          showWordCount={false}
                          toolbarContainer={toolbarHost}
                          pageWidthMode={pageWidthMode}
                          onTogglePageWidth={togglePageWidth}
                          onOpenWikilink={openWikilinkTarget}
                          suggestions={editorSuggestions}
                        />
                      </div>
                    </div>
                  </div>
                  {backlinksOpen ? (
                    <NoteSidePanel
                      backlinks={backlinks}
                      backlinksLoading={backlinksLoading}
                      backlinksErrorKey={backlinksError}
                      tags={tags}
                      tagsLoading={tagsLoading}
                      tagsErrorKey={tagsError}
                      outline={outline}
                      onSelectHeading={scrollToHeading}
                      onOpenNote={(path, title) => {
                        void selectNote(path, title);
                      }}
                      onRetryBacklinks={retryBacklinks}
                      onRetryTags={retryTags}
                      onClose={() => setBacklinksOpen(false)}
                    />
                  ) : null}
                </div>
                <footer className={styles.statusBar} aria-live="off">
                  <span>{t("notes.wordCount", { count: wordCount })}</span>
                  <span className={styles.statusDivider} aria-hidden="true">
                    ·
                  </span>
                  <span>
                    {t("notes.charCount", { count: charCount })}
                  </span>
                  <span className={styles.statusDivider} aria-hidden="true">
                    ·
                  </span>
                  <span>{t("notes.readingTime", { count: readingMinutes })}</span>
                </footer>
              </>
            ) : noteLoading ? (
              <div className={styles.noteState} role="status">
                <LoaderCircle className={styles.spinner} aria-hidden="true" />
                <span>{t("notes.loadingNote")}</span>
              </div>
            ) : noteError ? (
              <div className={styles.noteState} role="alert">
                <AlertTriangle aria-hidden="true" />
                <strong>{t("notes.noteLoadError")}</strong>
                <span>{t(`errors.${noteError}`)}</span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    if (selectedPath) {
                      void selectNote(selectedPath, activeTitle);
                    }
                  }}
                >
                  {t("common.retry")}
                </Button>
              </div>
            ) : (
              <section className={styles.hero} aria-labelledby="empty-title">
                <div className={styles.heroGlow} aria-hidden="true" />
                <span className={styles.heroIcon}>
                  <Sparkles aria-hidden="true" />
                </span>
                <h2 id="empty-title">
                  {notes.length === 0 ? t("vault.emptyTitle") : t("notes.selectTitle")}
                </h2>
                <p>
                  {notes.length === 0 ? t("vault.emptyBody") : t("notes.selectBody")}
                </p>
                <div className={styles.actions}>
                  <Button
                    icon={<FileText aria-hidden="true" />}
                    onClick={() => {
                      void requestCreate();
                    }}
                  >
                    {t("vault.newNote")}
                  </Button>
                </div>
              </section>
            )}
          </section>
        </div>

        <CreateNoteDialog
          open={createOpen}
          onOpenChange={(open) => {
            setCreateOpen(open);
            if (!open) {
              setCreateFolder(null);
            }
          }}
          onCreate={handleCreate}
          initialFolder={createFolder ?? ""}
        />
        <DeleteNoteDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          noteTitle={activeTitle}
          unsavedChanges={
            saveStatus === "unsaved" ||
            saveStatus === "saving" ||
            saveStatus === "error"
          }
          conflict={saveStatus === "conflict"}
          onConfirm={handleDelete}
        />
        <DeleteNoteDialog
          open={Boolean(pendingDelete)}
          onOpenChange={(open) => {
            if (!open) {
              setPendingDelete(null);
            }
          }}
          noteTitle={pendingDelete?.title ?? ""}
          onConfirm={handleDeletePending}
        />
        <CloseGuardDialog guard={closeGuard} />
        {titleContextMenu ? (
          <FloatingContextMenu
            x={titleContextMenu.x}
            y={titleContextMenu.y}
            label={t("notes.pageTitleLabel")}
            items={titleContextMenuItems}
            onClose={closeTitleContextMenu}
          />
        ) : null}
      </main>
    );
  },
);

interface SaveIndicatorProps {
  status: SaveStatus;
  errorKey: string | null;
  onReload: () => void;
  onOverwrite: () => void;
}

function SaveIndicator({
  status,
  errorKey,
  onReload,
  onOverwrite,
}: SaveIndicatorProps) {
  const { t } = useTranslation();

  if (status === "idle") {
    return null;
  }

  if (status === "error" || status === "conflict") {
    const conflict = status === "conflict";
    return (
      <div
        className={cx(styles.saveStatus, styles.saveProblem)}
        role="alert"
        title={t(`errors.${errorKey ?? "generic"}`)}
      >
        <AlertTriangle aria-hidden="true" />
        <span className={styles.saveLabel}>
          {t(conflict ? "notes.statusConflict" : "notes.statusError")}
        </span>
        <span className={styles.saveDetail}>
          {t(`errors.${errorKey ?? "generic"}`)}
        </span>
        {conflict ? (
          <span className={styles.conflictActions}>
            <button type="button" className={styles.linkButton} onClick={onReload}>
              {t("notes.conflictReload")}
            </button>
            <button type="button" className={styles.linkButton} onClick={onOverwrite}>
              {t("notes.conflictOverwrite")}
            </button>
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className={styles.saveStatus} role="status" aria-live="polite">
      {status === "saving" ? (
        <LoaderCircle className={styles.spinner} aria-hidden="true" />
      ) : status === "saved" ? (
        <Check aria-hidden="true" />
      ) : (
        <span className={styles.saveDot} aria-hidden="true" />
      )}
      <span>
        {status === "saving"
          ? t("notes.statusSaving")
          : status === "saved"
            ? t("notes.statusSaved")
            : t("notes.statusUnsaved")}
      </span>
    </div>
  );
}

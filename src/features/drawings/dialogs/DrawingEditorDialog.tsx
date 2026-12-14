import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AlertTriangle, LoaderCircle, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import {
  documentErrorKey,
  drawingsApi,
  type FileDocument,
} from "@/shared/documents/documents";
import { drawingTitleFromPath } from "@/features/notes/markdown/drawingReferences";
import { parseDrawingSceneAsync } from "@/features/drawings/lib/drawingScene";
import { useTheme } from "@/shared/lib/theme";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import {
  DocumentSaveIndicator,
  type DocumentSaveStatus,
} from "@/shared/documents/DocumentSaveStatus";
import styles from "@/features/drawings/dialogs/DrawingEditorDialog.module.css";

const DrawingEditor = lazy(() => import("@/features/drawings/components/DrawingEditor"));

const DRAWING_AUTOSAVE_DELAY = 900;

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

export interface DrawingEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  path: string | null;
  fallbackTitle?: string;
}

export function DrawingEditorDialog({
  open,
  onOpenChange,
  path,
  fallbackTitle,
}: DrawingEditorDialogProps) {
  const { t, i18n } = useTranslation();
  const { resolved: theme } = useTheme();

  const loadTokenRef = useRef(0);
  const activeDocumentRef = useRef<FileDocument | null>(null);
  const draftRef = useRef("");
  const savedContentRef = useRef("");
  const savedMtimeRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const savePromiseRef = useRef<Promise<boolean> | null>(null);
  const enqueueSaveRef = useRef<(force: boolean) => Promise<boolean>>(
    async () => true,
  );

  const [activeDocument, setActiveDocument] = useState<FileDocument | null>(null);
  const [initialData, setInitialData] =
    useState<ExcalidrawInitialDataState | null>(null);
  const [extras, setExtras] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(false);
  const [loadErrorKey, setLoadErrorKey] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<DocumentSaveStatus>("idle");
  const [saveErrorKey, setSaveErrorKey] = useState<string | null>(null);
  const [editorNonce, setEditorNonce] = useState(0);

  const language = i18n.resolvedLanguage?.startsWith("es") ? "es-ES" : "en";

  const clearSaveTimer = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const load = useCallback(
    async (targetPath: string) => {
      const token = ++loadTokenRef.current;
      clearSaveTimer();
      activeDocumentRef.current = null;
      savedMtimeRef.current = null;
      dirtyRef.current = false;
      setLoading(true);
      setLoadErrorKey(null);
      setActiveDocument(null);
      setInitialData(null);
      setExtras({});
      setSaveStatus("idle");
      setSaveErrorKey(null);

      try {
        const document = await drawingsApi.readDrawing(targetPath);
        if (token !== loadTokenRef.current) {
          return;
        }

        activeDocumentRef.current = document;
        draftRef.current = document.content;
        savedContentRef.current = document.content;
        savedMtimeRef.current = document.mtime;
        dirtyRef.current = false;
        setActiveDocument(document);
        setEditorNonce((value) => value + 1);

        const parsed = await parseDrawingSceneAsync(document.content);
        if (token !== loadTokenRef.current) {
          return;
        }
        if (!parsed) {
          setLoadErrorKey("invalidContent");
          setSaveStatus("idle");
          return;
        }

        setInitialData(parsed.initialData);
        setExtras(parsed.extras);
        setLoadErrorKey(null);
        setSaveStatus("saved");
      } catch (cause) {
        if (token === loadTokenRef.current) {
          setLoadErrorKey(documentErrorKey(cause));
        }
      } finally {
        if (token === loadTokenRef.current) {
          setLoading(false);
        }
      }
    },
    [clearSaveTimer],
  );

  useEffect(() => {
    if (!open || !path) {
      return;
    }
    void load(path);
    return () => {
      loadTokenRef.current += 1;
      clearSaveTimer();
      void enqueueSaveRef.current(false);
    };
  }, [open, path, load, clearSaveTimer]);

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

        savedContentRef.current = content;
        savedMtimeRef.current = result.mtime;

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
          }, DRAWING_AUTOSAVE_DELAY);
        }

        return true;
      } catch (cause) {
        if (activeDocumentRef.current?.path === document.path) {
          const key = documentErrorKey(cause);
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
      const pathAtStart = activeDocumentRef.current?.path;
      if (!pathAtStart) {
        return true;
      }

      while (savePromiseRef.current) {
        const pendingSaved = await savePromiseRef.current;
        if (!pendingSaved) {
          return false;
        }
      }

      if (activeDocumentRef.current?.path !== pathAtStart) {
        return true;
      }

      let shouldForce = force;
      while (
        activeDocumentRef.current?.path === pathAtStart &&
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

  const editorFlushRef = useRef<(() => Promise<string | null>) | null>(null);

  const handleEditorDirty = useCallback(() => {
    dirtyRef.current = true;
    setSaveStatus((prev) => (prev === "unsaved" ? prev : "unsaved"));
    setSaveErrorKey((prev) => (prev === null ? prev : null));
  }, []);

  const handleChangeContent = useCallback(
    (content: string) => {
      draftRef.current = content;
      const dirty = content !== savedContentRef.current;
      dirtyRef.current = dirty;

      if (dirty) {
        setSaveStatus((prev) => (prev === "unsaved" ? prev : "unsaved"));
        setSaveErrorKey((prev) => (prev === null ? prev : null));
        clearSaveTimer();
        saveTimerRef.current = window.setTimeout(() => {
          saveTimerRef.current = null;
          void enqueueSaveRef.current(false);
        }, DRAWING_AUTOSAVE_DELAY);
      } else {
        clearSaveTimer();
        setSaveStatus((prev) => (prev === "saved" ? prev : "saved"));
        setSaveErrorKey((prev) => (prev === null ? prev : null));
      }
    },
    [clearSaveTimer],
  );

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        clearSaveTimer();
        void enqueueSaveRef.current(false);
      }
      onOpenChange(nextOpen);
    },
    [clearSaveTimer, onOpenChange],
  );

  const handleManualSave = useCallback(() => {
    void enqueueSave(false);
  }, [enqueueSave]);

  const handleOverwrite = useCallback(() => {
    void enqueueSave(true);
  }, [enqueueSave]);

  const handleReload = useCallback(() => {
    if (path) {
      void load(path);
    }
  }, [load, path]);

  const resolvedTitle =
    activeDocument?.title?.trim() ||
    fallbackTitle?.trim() ||
    (path ? drawingTitleFromPath(path) : "") ||
    t("documents.untitled");

  return (
    <DialogPrimitive.Root
      open={open && Boolean(path)}
      onOpenChange={handleOpenChange}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={styles.overlay} />
        <DialogPrimitive.Content className={styles.content}>
          <header className={styles.header}>
            <div className={styles.headingBlock}>
              <DialogPrimitive.Title className={styles.title}>
                {resolvedTitle}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className={styles.description}>
                {t("notes.drawingEditorDescription")}
              </DialogPrimitive.Description>
              {path ? (
                <span className={styles.path} title={path}>
                  {path}
                </span>
              ) : null}
            </div>
            <div className={styles.headerActions}>
              <DocumentSaveIndicator
                status={saveStatus}
                errorKey={saveErrorKey}
                onReload={handleReload}
                onOverwrite={handleOverwrite}
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={handleManualSave}
                disabled={!activeDocument || saveStatus === "saving"}
              >
                {t("drawings.save")}
              </Button>
              <DialogPrimitive.Close asChild>
                <IconButton
                  label={t("common.close")}
                  icon={<X aria-hidden="true" />}
                  size="sm"
                />
              </DialogPrimitive.Close>
            </div>
          </header>

          <div className={styles.body}>
            {loading ? (
              <div className={styles.state} role="status">
                <LoaderCircle className={styles.spinner} aria-hidden="true" />
                <span>{t("drawings.loading")}</span>
              </div>
            ) : loadErrorKey ? (
              <div className={styles.state} role="alert">
                <AlertTriangle aria-hidden="true" />
                <strong>{t("drawings.loadError")}</strong>
                <span>{t(`errors.${loadErrorKey}`)}</span>
                <Button variant="secondary" size="sm" onClick={handleReload}>
                  {t("common.retry")}
                </Button>
              </div>
            ) : initialData ? (
              <EditorBoundary
                key={`${path ?? ""}:${editorNonce}`}
                fallback={
                  <div className={styles.state} role="alert">
                    <AlertTriangle aria-hidden="true" />
                    <strong>{t("drawings.editorError")}</strong>
                  </div>
                }
              >
                <Suspense
                  fallback={
                    <div className={styles.state} role="status">
                      <LoaderCircle className={styles.spinner} aria-hidden="true" />
                      <span>{t("drawings.editorLoading")}</span>
                    </div>
                  }
                >
                  <DrawingEditor
                    key={`${path ?? ""}:${editorNonce}`}
                    title={resolvedTitle}
                    initialData={initialData}
                    extras={extras}
                    theme={theme}
                    langCode={language}
                    onDirty={handleEditorDirty}
                    flushRef={editorFlushRef}
                    onChangeContent={handleChangeContent}
                  />
                </Suspense>
              </EditorBoundary>
            ) : null}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

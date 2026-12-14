import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import "@xyflow/react/dist/style.css";
import {
  AlertTriangle,
  Copy,
  Eraser,
  ExternalLink,
  FileText,
  LayoutDashboard,
  LoaderCircle,
  Maximize2,
  MousePointer2,
  PanelLeft,
  PenTool,
  Save,
  Sparkles,
  Trash2,
  Type,
  X,
} from "lucide-react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
} from "@xyflow/react";
import type {
  Connection,
  Edge,
  EdgeChangeset,
  NodeChangeset,
  OnSelectionChangeParams,
  ReactFlowInstance,
} from "@xyflow/react";
import { isTauri, type VaultSummary } from "@/shared/lib/tauri";
import { subscribeToDriveEvents } from "@/features/drive/api/drive";
import {
  canHandleRenameShortcut,
  documentErrorKey,
  documentPathForTitle,
  drawingsApi,
  canvasesApi,
  hasOpenDialog,
  isEditableElement,
  moveDocumentToFolder,
  type FileDocument,
  type FileSummary,
  type OpenDocumentRequest,
} from "@/shared/documents/documents";
import { noteErrorKey, notesApi } from "@/features/notes/api/notes";
import {
  createCanvasId,
  parseCanvasSceneAsync,
  serializeCanvasSceneAsync,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
} from "@/features/canvas/lib/canvasScene";
import { useTheme } from "@/shared/lib/theme";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { useCloseGuard } from "@/shared/hooks/useCloseGuard";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import {
  FloatingContextMenu,
  type ContextMenuItem,
} from "@/shared/ui/ContextMenu";
import { DocumentListPanel } from "@/shared/documents/DocumentListPanel";
import {
  DocumentSaveIndicator,
  type DocumentSaveStatus,
} from "@/shared/documents/DocumentSaveStatus";
import { CreateDocumentDialog } from "@/shared/documents/CreateDocumentDialog";
import { DeleteDocumentDialog } from "@/shared/documents/DeleteDocumentDialog";
import { RenameDocumentDialog } from "@/shared/documents/RenameDocumentDialog";
import { CloseGuardDialog } from "@/shared/layout/CloseGuardDialog";
import {
  CanvasNodeActionsContext,
  TextNodeChangeContext,
} from "@/features/canvas/components/CanvasNodeContext";
import {
  DrawingCanvasNode,
  NoteCanvasNode,
  TextCanvasNode,
  type CanvasFlowNode,
} from "@/features/canvas/components/CanvasNodes";
import { cx } from "@/shared/lib/cx";
import type { DocumentWorkspaceHandle } from "@/features/drawings/DrawingsWorkspace";
import styles from "@/features/canvas/CanvasWorkspace.module.css";

const AUTOSAVE_DELAY = 1000;
const NODE_WIDTH = 264;
const NODE_HEIGHT = 122;

const nodeTypes = {
  note: NoteCanvasNode,
  drawing: DrawingCanvasNode,
  text: TextCanvasNode,
};

function toFlowNode(record: CanvasNodeRecord): CanvasFlowNode {
  return {
    id: record.id,
    type: record.type,
    position: record.position,
    data: record.data,
    initialWidth: NODE_WIDTH,
    initialHeight: NODE_HEIGHT,
  };
}

function toFlowEdge(record: CanvasEdgeRecord): Edge {
  return {
    id: record.id,
    source: record.source,
    target: record.target,
    interactionWidth: 24,
  };
}

function toNodeRecord(node: CanvasFlowNode): CanvasNodeRecord {
  return {
    id: node.id,
    type:
      node.type === "drawing"
        ? "drawing"
        : node.type === "text"
          ? "text"
          : "note",
    position: { x: node.position.x, y: node.position.y },
    data: node.data,
  };
}

function toEdgeRecord(edge: Edge): CanvasEdgeRecord {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
  };
}

function nodePosition(index: number): { x: number; y: number } {
  return {
    x: 80 + (index % 3) * 328,
    y: 72 + Math.floor(index / 3) * 216,
  };
}

function changedNodes(changes: NodeChangeset<CanvasFlowNode>): boolean {
  return changes
    .toArray()
    .some(
      (change) =>
        change.type === "add" ||
        change.type === "remove" ||
        change.type === "replace" ||
        (change.type === "position" && change.dragging !== true),
    );
}

function changedEdges(changes: EdgeChangeset<Edge>): boolean {
  return changes
    .toArray()
    .some(
      (change) =>
        change.type === "add" || change.type === "remove" || change.type === "replace",
    );
}

export interface CanvasWorkspaceProps {
  vault: VaultSummary;
  active?: boolean;
  openRequest?: OpenDocumentRequest | null;
  newCanvasRequest?: number;
  openListRequest?: number;
  onOpenNote?: (path: string, title: string) => void;
  onOpenDrawing?: (path: string, title: string) => void;
}

export const CanvasWorkspace = forwardRef<
  DocumentWorkspaceHandle,
  CanvasWorkspaceProps
>(function CanvasWorkspace(
  {
    vault,
    active = true,
    openRequest,
    newCanvasRequest,
    openListRequest,
    onOpenNote,
    onOpenDrawing,
  },
  ref,
) {
  const { t } = useTranslation();
  const { resolved: theme } = useTheme();
  const isMobile = useMediaQuery("(max-width: 900px)");

  const activeCanvasRef = useRef<FileDocument | null>(null);
  const activeTitleRef = useRef("");
  const savedContentRef = useRef("");
  const savedMtimeRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const sceneInvalidRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const savePromiseRef = useRef<Promise<boolean> | null>(null);
  const enqueueSaveRef = useRef<(force: boolean) => Promise<boolean>>(async () => true);
  const lastSaveErrorRef = useRef<unknown>(null);
  const deletingRef = useRef(false);
  const loadTokenRef = useRef(0);
  const nodesRef = useRef<CanvasFlowNode[]>([]);
  const edgesRef = useRef<Edge[]>([]);
  const flowInstanceRef = useRef<ReactFlowInstance<CanvasFlowNode, Edge> | null>(
    null,
  );
  const selectionRef = useRef<{
    nodes: Set<string>;
    edges: Set<string>;
  }>({ nodes: new Set(), edges: new Set() });
  const nodeClipboardRef = useRef<{
    nodes: CanvasFlowNode[];
    edges: Edge[];
    pasteCount: number;
  } | null>(null);

  const [canvases, setCanvases] = useState<FileSummary[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [createFolderTarget, setCreateFolderTarget] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [activeCanvas, setActiveCanvas] = useState<FileDocument | null>(null);
  const [activeTitle, setActiveTitle] = useState("");
  const [sceneLoading, setSceneLoading] = useState(false);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<DocumentSaveStatus>("idle");
  const [saveErrorKey, setSaveErrorKey] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<FileSummary | null>(null);
  const [renameTarget, setRenameTarget] = useState<FileSummary | null>(null);
  const [sceneNonce, setSceneNonce] = useState(0);
  const [listPanelOpen, setListPanelOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [blockedSwitch, setBlockedSwitch] = useState<{
    title: string;
    errorKey: string | null;
  } | null>(null);
  const [paletteNotes, setPaletteNotes] = useState<FileSummary[]>([]);
  const [paletteDrawings, setPaletteDrawings] = useState<FileSummary[]>([]);
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [paletteError, setPaletteError] = useState<string | null>(null);
  const [paletteNonce, setPaletteNonce] = useState(0);
  const dirtyVersionRef = useRef(0);
  const [hasSelection, setHasSelection] = useState(false);
  const [contextMenu, setContextMenu] = useState<
    | { kind: "node"; x: number; y: number; nodeId: string }
    | { kind: "pane"; x: number; y: number }
    | null
  >(null);

  const [nodes, setNodes, baseOnNodesChange] = useNodesState<CanvasFlowNode>([]);
  const [edges, setEdges, baseOnEdgesChange] = useEdgesState<Edge>([]);

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  const clearSaveTimer = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const loadCanvases = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const [list, folderList] = await Promise.all([
        canvasesApi.listCanvases(),
        typeof canvasesApi.listFolders === "function"
          ? canvasesApi.listFolders().catch(() => [] as string[])
          : Promise.resolve([] as string[]),
      ]);
      setCanvases(list);
      setFolders(folderList);
    } catch (cause) {
      const key = documentErrorKey(cause);
      setListError(key === "notTauri" ? null : key);
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCanvases();
  }, [loadCanvases]);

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
          void loadCanvases();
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
  }, [loadCanvases]);

  useEffect(() => {
    if (!paletteOpen) {
      return;
    }
    let cancelled = false;
    setPaletteLoading(true);
    setPaletteError(null);
    void Promise.all([notesApi.listNotes(), drawingsApi.listDrawings()])
      .then(([notes, drawings]) => {
        if (cancelled) {
          return;
        }
        setPaletteNotes(notes);
        setPaletteDrawings(drawings);
      })
      .catch((cause: unknown) => {
        if (cancelled) {
          return;
        }
        const noteKey = noteErrorKey(cause);
        const key = noteKey === "notTauri" ? documentErrorKey(cause) : noteKey;
        setPaletteError(key === "notTauri" ? null : key);
      })
      .finally(() => {
        if (!cancelled) {
          setPaletteLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [paletteOpen, paletteNonce]);

  const applyCanvas = useCallback(
    async (document: FileDocument, title?: string): Promise<boolean> => {
      clearSaveTimer();
      const token = ++loadTokenRef.current;
      const resolvedTitle =
        document.title?.trim() ||
        title?.trim() ||
        activeTitleRef.current ||
        t("documents.untitled");
      const parsed = await parseCanvasSceneAsync(document.content);
      if (token !== loadTokenRef.current) {
        return false;
      }
      activeCanvasRef.current = document;
      activeTitleRef.current = resolvedTitle;
      savedContentRef.current = document.content;
      savedMtimeRef.current = document.mtime;
      dirtyRef.current = false;
      sceneInvalidRef.current = false;
      lastSaveErrorRef.current = null;
      setActiveCanvas(document);
      setActiveTitle(resolvedTitle);
      setSelectedPath(document.path);
      setSceneLoading(false);
      setSaveErrorKey(null);
      setBlockedSwitch(null);
      setHasSelection(false);
      setSceneNonce((value) => value + 1);
      selectionRef.current = { nodes: new Set(), edges: new Set() };

      if (!parsed) {
        sceneInvalidRef.current = true;
        nodesRef.current = [];
        edgesRef.current = [];
        setNodes([]);
        setEdges([]);
        setSceneError("invalidContent");
        setSaveStatus("idle");
        return false;
      }

      const nextNodes = parsed.nodes.map(toFlowNode);
      const nextEdges = parsed.edges.map(toFlowEdge);
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      dirtyVersionRef.current = 0;
      setNodes(nextNodes);
      setEdges(nextEdges);
      setSceneError(null);
      setSaveStatus("saved");
      return true;
    },
    [clearSaveTimer, setEdges, setNodes, t],
  );

  const runSave = useCallback(
    async (force: boolean): Promise<boolean> => {
      const document = activeCanvasRef.current;
      if (!document || sceneInvalidRef.current) {
        return true;
      }
      const expectedMtime = force ? null : savedMtimeRef.current;

      setSaveStatus("saving");
      setSaveErrorKey(null);
      const saveVersion = dirtyVersionRef.current;

      try {
        const content = await serializeCanvasSceneAsync(
          nodesRef.current.map(toNodeRecord),
          edgesRef.current.map(toEdgeRecord),
        );
        const result = await canvasesApi.saveCanvas(
          document.path,
          content,
          expectedMtime,
        );
        if (activeCanvasRef.current?.path !== document.path) {
          return true;
        }

        lastSaveErrorRef.current = null;
        savedContentRef.current = content;
        savedMtimeRef.current = result.mtime;
        setCanvases((current) =>
          current.map((item) =>
            item.path === document.path ? { ...item, mtime: result.mtime } : item,
          ),
        );

        if (dirtyVersionRef.current === saveVersion) {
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
        if (activeCanvasRef.current?.path === document.path) {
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
      const path = activeCanvasRef.current?.path;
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

      if (activeCanvasRef.current?.path !== path || deletingRef.current) {
        return true;
      }

      let shouldForce = force;
      while (
        activeCanvasRef.current?.path === path &&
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

  const markDirty = useCallback(() => {
    dirtyVersionRef.current += 1;
    dirtyRef.current = true;
    setSaveStatus((prev) => (prev === "unsaved" ? prev : "unsaved"));
    setSaveErrorKey((prev) => (prev === null ? prev : null));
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

  const handleNodesChange = useCallback(
    (changes: NodeChangeset<CanvasFlowNode>) => {
      baseOnNodesChange(changes);
      if (changedNodes(changes)) {
        markDirty();
      }
    },
    [baseOnNodesChange, markDirty],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChangeset<Edge>) => {
      baseOnEdgesChange(changes);
      if (changedEdges(changes)) {
        markDirty();
      }
    },
    [baseOnEdgesChange, markDirty],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      setEdges((current) =>
        addEdge({ ...connection, id: createCanvasId("edge") }, current),
      );
      markDirty();
    },
    [markDirty, setEdges],
  );

  const handleSelectionChange = useCallback((params: OnSelectionChangeParams) => {
    selectionRef.current = {
      nodes: new Set(params.nodes.map((node) => node.id)),
      edges: new Set(params.edges.map((edge) => edge.id)),
    };
    setHasSelection(params.nodes.length > 0 || params.edges.length > 0);
  }, []);

  const deleteSelection = useCallback(() => {
    const selected = selectionRef.current;
    if (selected.nodes.size === 0 && selected.edges.size === 0) {
      return;
    }
    setNodes((current) => current.filter((node) => !selected.nodes.has(node.id)));
    setEdges((current) =>
      current.filter(
        (edge) =>
          !selected.edges.has(edge.id) &&
          !selected.nodes.has(edge.source) &&
          !selected.nodes.has(edge.target),
      ),
    );
    selectionRef.current = { nodes: new Set(), edges: new Set() };
    setHasSelection(false);
    markDirty();
  }, [markDirty, setEdges, setNodes]);

  const deleteEdge = useCallback(
    (edgeId: string) => {
      setEdges((current) => current.filter((edge) => edge.id !== edgeId));
      selectionRef.current = {
        nodes: selectionRef.current.nodes,
        edges: new Set(
          [...selectionRef.current.edges].filter((id) => id !== edgeId),
        ),
      };
      markDirty();
    },
    [markDirty, setEdges],
  );

  const addNote = useCallback(
    (note: FileSummary) => {
      setNodes((current) => {
        const next: CanvasFlowNode = {
          id: createCanvasId("note"),
          type: "note",
          position: nodePosition(current.length),
          initialWidth: NODE_WIDTH,
          initialHeight: NODE_HEIGHT,
          data: {
            label: note.title,
            title: note.title,
            path: note.path,
          },
        };
        return [...current, next];
      });
      markDirty();
    },
    [markDirty, setNodes],
  );

  const addDrawing = useCallback(
    (drawing: FileSummary) => {
      setNodes((current) => {
        const next: CanvasFlowNode = {
          id: createCanvasId("drawing"),
          type: "drawing",
          position: nodePosition(current.length),
          initialWidth: NODE_WIDTH,
          initialHeight: NODE_HEIGHT,
          data: {
            label: drawing.title,
            title: drawing.title,
            path: drawing.path,
          },
        };
        return [...current, next];
      });
      markDirty();
    },
    [markDirty, setNodes],
  );

  const addTextCard = useCallback(() => {
    setNodes((current) => {
      const next: CanvasFlowNode = {
        id: createCanvasId("text"),
        type: "text",
        position: nodePosition(current.length),
        initialWidth: 280,
        initialHeight: 140,
        data: {
          label: "",
          title: t("canvases.textNode", { defaultValue: "Text" }),
        },
      };
      return [...current, next];
    });
    markDirty();
  }, [markDirty, setNodes, t]);

  const updateTextNode = useCallback(
    (nodeId: string, text: string) => {
      setNodes((current) =>
        current.map((node) =>
          node.id === nodeId
            ? { ...node, data: { ...node.data, label: text } }
            : node,
        ),
      );
      markDirty();
    },
    [markDirty, setNodes],
  );

  const openNode = useCallback(
    (nodeId: string) => {
      const node = nodesRef.current.find((candidate) => candidate.id === nodeId);
      if (!node) {
        return;
      }
      const path = node.data.path;
      if (typeof path !== "string" || path.length === 0) {
        return;
      }
      const title =
        (typeof node.data.title === "string" && node.data.title) ||
        (typeof node.data.label === "string" && node.data.label) ||
        t("documents.untitled");
      void (async () => {
        const saved = await enqueueSave(false);
        if (!saved) {
          return;
        }
        if (node.type === "drawing") {
          onOpenDrawing?.(path, title);
        } else {
          onOpenNote?.(path, title);
        }
      })();
    },
    [enqueueSave, onOpenDrawing, onOpenNote, t],
  );

  const nodeActions = useMemo(
    () => ({
      openNode,
      noteLabel: t("canvases.noteNode"),
      drawingLabel: t("canvases.drawingNode"),
      openNoteLabel: t("canvases.openNote"),
      openDrawingLabel: t("canvases.openDrawing"),
      untitledLabel: t("documents.untitled"),
    }),
    [openNode, t],
  );

  const ariaLabels = useMemo(
    () => ({
      "controls.ariaLabel": t("canvases.zoomControls"),
      "controls.zoomIn.ariaLabel": t("canvases.zoomIn"),
      "controls.zoomOut.ariaLabel": t("canvases.zoomOut"),
      "controls.fitView.ariaLabel": t("canvases.fitView"),
      "controls.interactive.ariaLabel": t("canvases.interactive"),
      "minimap.ariaLabel": t("canvases.title"),
      "handle.ariaLabel": t("canvases.connectionHandle"),
      "node.a11yDescription.default": t("canvases.nodeDescription"),
    }),
    [t],
  );

    const selectCanvas = useCallback(
      async (path: string, title: string) => {
        if (isMobile) {
          setListPanelOpen(false);
        }
        if (activeCanvasRef.current?.path === path) {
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
      setActiveCanvas(null);
      activeCanvasRef.current = null;
      nodesRef.current = [];
      edgesRef.current = [];
      setNodes([]);
      setEdges([]);
      setSceneLoading(true);
      setSceneError(null);
      setSaveStatus("idle");
      setSaveErrorKey(null);

      try {
        const document = await canvasesApi.readCanvas(path);
        if (token !== loadTokenRef.current) {
          return;
        }
        await applyCanvas(document, title);
      } catch (cause) {
        if (token === loadTokenRef.current) {
          setSceneError(documentErrorKey(cause));
          setSceneLoading(false);
        }
      }
    },
    [
      applyCanvas,
      enqueueSave,
      isMobile,
      saveErrorKey,
      saveStatus,
      setEdges,
      setNodes,
    ],
  );

  const handledOpenRequestRef = useRef(0);
  useEffect(() => {
    if (!openRequest || openRequest.nonce === handledOpenRequestRef.current) {
      return;
    }
    handledOpenRequestRef.current = openRequest.nonce;
    void selectCanvas(openRequest.path, openRequest.title);
  }, [openRequest, selectCanvas]);

  const requestCreate = useCallback(async () => {
    if (dirtyRef.current || savePromiseRef.current) {
      const saved = await enqueueSave(false);
      if (!saved) {
        return;
      }
    }
    setCreateOpen(true);
  }, [enqueueSave]);

  const previousNewRequest = useRef(newCanvasRequest ?? 0);
  useEffect(() => {
    const next = newCanvasRequest ?? 0;
    if (next !== previousNewRequest.current) {
      previousNewRequest.current = next;
      void requestCreate();
    }
  }, [newCanvasRequest, requestCreate]);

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
        ? await canvasesApi.createCanvas(title, createFolderTarget)
        : await canvasesApi.createCanvas(title);
      setCreateFolderTarget(null);
      const resolvedTitle = created.title?.trim() || title;
      const summary: FileSummary = {
        path: created.path,
        title: resolvedTitle,
        mtime: created.mtime,
      };
      setCanvases((current) =>
        [...current.filter((item) => item.path !== summary.path), summary].sort(
          (left, right) => left.path.localeCompare(right.path),
        ),
      );
      await applyCanvas(created, resolvedTitle);
      if (isMobile) {
        setListPanelOpen(false);
      }
    },
    [applyCanvas, createFolderTarget, isMobile],
  );

  const handleCreateFolder = useCallback(
    async (folder: string) => {
      await canvasesApi.createFolder(folder);
      await loadCanvases();
    },
    [loadCanvases],
  );

  const handleRenameFolder = useCallback(
    async (oldFolder: string, newFolder: string) => {
      await canvasesApi.renameFolder(oldFolder, newFolder);
      const oldPrefix = `${oldFolder}/`;
      const normalizedNew = newFolder.startsWith("canvases/")
        ? newFolder
        : `canvases/${newFolder}`;
      if (activeCanvasRef.current?.path.startsWith(oldPrefix)) {
        const nextPath = `${normalizedNew}/${activeCanvasRef.current.path.slice(oldPrefix.length)}`;
        activeCanvasRef.current = { ...activeCanvasRef.current, path: nextPath };
        setActiveCanvas((current) =>
          current ? { ...current, path: nextPath } : current,
        );
        setSelectedPath(nextPath);
      }
      await loadCanvases();
    },
    [loadCanvases],
  );

  const handleDeleteFolder = useCallback(
    async (folder: string) => {
      await canvasesApi.deleteFolder(folder);
      const prefix = `${folder}/`;
      if (activeCanvasRef.current?.path.startsWith(prefix)) {
        activeCanvasRef.current = null;
        setActiveCanvas(null);
        setSelectedPath(null);
        setNodes([]);
        setEdges([]);
        setSaveStatus("idle");
      }
      await loadCanvases();
    },
    [loadCanvases, setEdges, setNodes],
  );

  const handleMoveCanvas = useCallback(
    async (oldPath: string, destinationFolder: string) => {
      const newPath = moveDocumentToFolder(oldPath, destinationFolder, "canvases");
      if (newPath === oldPath) {
        return;
      }
      if (activeCanvasRef.current?.path === oldPath) {
        const saved = await enqueueSave(false);
        if (!saved) {
          return;
        }
      }
      const renamed = await canvasesApi.renameCanvas(oldPath, newPath);
      const resolvedTitle = renamed.title?.trim() || renamed.path;
      setCanvases((current) =>
        current
          .map((item) =>
            item.path === oldPath
              ? { path: renamed.path, title: resolvedTitle, mtime: renamed.mtime }
              : item,
          )
          .sort((left, right) => left.path.localeCompare(right.path)),
      );
      if (activeCanvasRef.current?.path === oldPath) {
        activeCanvasRef.current = renamed;
        setActiveCanvas(renamed);
        setSelectedPath(renamed.path);
      }
    },
    [enqueueSave],
  );

  const handleDelete = useCallback(async () => {
    const canvas = activeCanvasRef.current;
    if (!canvas) {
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
    if (activeCanvasRef.current?.path !== canvas.path) {
      return;
    }

    deletingRef.current = true;
    try {
      await canvasesApi.deleteCanvas(canvas.path);
    } finally {
      deletingRef.current = false;
    }

    loadTokenRef.current += 1;
    dirtyRef.current = false;
    sceneInvalidRef.current = false;
    lastSaveErrorRef.current = null;
    activeCanvasRef.current = null;
    savedMtimeRef.current = null;
    savedContentRef.current = "";
    activeTitleRef.current = "";
    nodesRef.current = [];
    edgesRef.current = [];
    setCanvases((current) => current.filter((item) => item.path !== canvas.path));
    setActiveCanvas(null);
    setActiveTitle("");
    setSelectedPath(null);
    setNodes([]);
    setEdges([]);
    setSceneError(null);
    setSaveStatus("idle");
    setSaveErrorKey(null);
    setBlockedSwitch(null);
  }, [enqueueSave, saveStatus, setEdges, setNodes]);

  const requestDeleteCanvas = useCallback((item: FileSummary) => {
    if (activeCanvasRef.current?.path === item.path) {
      setDeleteOpen(true);
      return;
    }
    setPendingDelete(item);
  }, []);

  const handleDeletePending = useCallback(async () => {
    if (!pendingDelete) {
      return;
    }
    await canvasesApi.deleteCanvas(pendingDelete.path);
    setCanvases((current) =>
      current.filter((item) => item.path !== pendingDelete.path),
    );
    setPendingDelete(null);
  }, [pendingDelete]);

  const handleDuplicateCanvas = useCallback(
    async (item: FileSummary, destinationFolder?: string) => {
      if (activeCanvasRef.current?.path === item.path) {
        const saved = await enqueueSave(false);
        if (!saved) {
          return;
        }
      }
      const source = await canvasesApi.readCanvas(item.path);
      const itemFolder = item.path.split("/").slice(0, -1).join("/");
      const targetFolder = destinationFolder ?? itemFolder;
      const created = await canvasesApi.createCanvas(
        item.title,
        targetFolder || undefined,
      );
      await canvasesApi.saveCanvas(created.path, source.content, created.mtime);
      await loadCanvases();
    },
    [enqueueSave, loadCanvases],
  );

  const handleRenameCanvas = useCallback(
    async (oldPath: string, newTitle: string) => {
      const newPath = documentPathForTitle(oldPath, newTitle, ".canvas.json");
      if (newPath === oldPath) {
        return;
      }
      if (activeCanvasRef.current?.path === oldPath) {
        const saved = await enqueueSave(false);
        if (!saved) {
          throw lastSaveErrorRef.current ?? new Error("Save failed");
        }
      }

      const renamed = await canvasesApi.renameCanvas(oldPath, newPath);
      const resolvedTitle =
        renamed.title?.trim() || newTitle.trim() || t("documents.untitled");
      const summary: FileSummary = {
        path: renamed.path,
        title: resolvedTitle,
        mtime: renamed.mtime,
      };
      setCanvases((current) =>
        [
          ...current.filter(
            (item) => item.path !== oldPath && item.path !== renamed.path,
          ),
          summary,
        ].sort((left, right) => left.path.localeCompare(right.path)),
      );

      if (activeCanvasRef.current?.path === oldPath) {
        activeCanvasRef.current = renamed;
        activeTitleRef.current = resolvedTitle;
        savedMtimeRef.current = renamed.mtime;
        setActiveCanvas(renamed);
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
      const targetPath = selectedPath ?? activeCanvasRef.current?.path ?? null;
      if (!targetPath) {
        return;
      }
      const target =
        canvases.find((item) => item.path === targetPath) ??
        (activeCanvasRef.current?.path === targetPath
          ? {
              path: activeCanvasRef.current.path,
              title: activeTitleRef.current || activeCanvasRef.current.title,
              mtime: activeCanvasRef.current.mtime,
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
  }, [active, canvases, selectedPath]);

  const handleManualSave = useCallback(() => {
    void enqueueSave(false);
  }, [enqueueSave]);

  const handleOverwrite = useCallback(() => {
    void enqueueSave(true);
  }, [enqueueSave]);

  const reloadActive = useCallback(async () => {
    const canvas = activeCanvasRef.current;
    if (!canvas) {
      return;
    }
    clearSaveTimer();
    const token = ++loadTokenRef.current;
    setSceneLoading(true);
    try {
      const fresh = await canvasesApi.readCanvas(canvas.path);
      if (token !== loadTokenRef.current) {
        return;
      }
      await applyCanvas(fresh);
    } catch (cause) {
      if (token === loadTokenRef.current) {
        setSceneError(documentErrorKey(cause));
      }
    } finally {
      if (token === loadTokenRef.current) {
        setSceneLoading(false);
      }
    }
  }, [applyCanvas, clearSaveTimer]);

  const retryScene = useCallback(() => {
    if (!selectedPath) {
      return;
    }
    const title = activeTitleRef.current;
    void (async () => {
      const token = ++loadTokenRef.current;
      setSceneLoading(true);
      setSceneError(null);
      try {
        const document = await canvasesApi.readCanvas(selectedPath);
        if (token !== loadTokenRef.current) {
          return;
        }
        await applyCanvas(document, title);
      } catch (cause) {
        if (token === loadTokenRef.current) {
          setSceneError(documentErrorKey(cause));
          setSceneLoading(false);
        }
      }
    })();
  }, [applyCanvas, selectedPath]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = event.metaKey || event.ctrlKey;
      if (!modifier || event.altKey || event.shiftKey || hasOpenDialog()) {
        return;
      }
      if (isEditableElement(event.target)) {
        return;
      }
      if (event.target instanceof Element && event.target.closest("aside")) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "s" && activeCanvasRef.current) {
        event.preventDefault();
        void enqueueSave(false);
        return;
      }
      if (key === "n") {
        event.preventDefault();
        void requestCreate();
        return;
      }
      if (!activeCanvasRef.current) {
        return;
      }
      if (key === "a") {
        event.preventDefault();
        const allIds = new Set(nodesRef.current.map((node) => node.id));
        selectionRef.current = { nodes: allIds, edges: new Set() };
        setNodes((current) =>
          current.map((node) => (node.selected ? node : { ...node, selected: true })),
        );
        setHasSelection(allIds.size > 0);
        return;
      }
      if (key === "c") {
        const textSelection = window.getSelection()?.toString();
        if (textSelection) {
          return;
        }
        const selectedNodes = nodesRef.current.filter((node) =>
          selectionRef.current.nodes.has(node.id),
        );
        if (selectedNodes.length === 0) {
          return;
        }
        event.preventDefault();
        const selectedIds = new Set(selectedNodes.map((node) => node.id));
        const internalEdges = edgesRef.current.filter(
          (edge) => selectedIds.has(edge.source) && selectedIds.has(edge.target),
        );
        nodeClipboardRef.current = {
          nodes: selectedNodes.map((node) => ({ ...node, data: { ...node.data } })),
          edges: internalEdges.map((edge) => ({ ...edge })),
          pasteCount: 0,
        };
        return;
      }
      if (key === "x") {
        const selectedNodes = nodesRef.current.filter((node) =>
          selectionRef.current.nodes.has(node.id),
        );
        if (selectedNodes.length === 0) {
          return;
        }
        event.preventDefault();
        const selectedIds = new Set(selectedNodes.map((node) => node.id));
        const internalEdges = edgesRef.current.filter(
          (edge) => selectedIds.has(edge.source) && selectedIds.has(edge.target),
        );
        nodeClipboardRef.current = {
          nodes: selectedNodes.map((node) => ({ ...node, data: { ...node.data } })),
          edges: internalEdges.map((edge) => ({ ...edge })),
          pasteCount: 0,
        };
        deleteSelection();
        return;
      }
      if (key === "v") {
        const clip = nodeClipboardRef.current;
        if (!clip || clip.nodes.length === 0) {
          return;
        }
        event.preventDefault();
        clip.pasteCount += 1;
        const offset = 32 * clip.pasteCount;
        const idMap = new Map<string, string>();
        const clonedNodes: CanvasFlowNode[] = clip.nodes.map((node) => {
          const nextId = createCanvasId(node.type ?? "note");
          idMap.set(node.id, nextId);
          return {
            ...node,
            id: nextId,
            position: {
              x: node.position.x + offset,
              y: node.position.y + offset,
            },
            data: { ...node.data },
            selected: true,
          };
        });
        const clonedEdges: Edge[] = clip.edges.flatMap((edge): Edge[] => {
          const source = idMap.get(edge.source);
          const target = idMap.get(edge.target);
          if (!source || !target) {
            return [];
          }
          return [
            {
              ...edge,
              id: createCanvasId("edge"),
              source,
              target,
              selected: false,
            },
          ];
        });
        const pastedIds = new Set(clonedNodes.map((node) => node.id));
        selectionRef.current = { nodes: pastedIds, edges: new Set() };
        setNodes((current) => [
          ...current.map((node) => (node.selected ? { ...node, selected: false } : node)),
          ...clonedNodes,
        ]);
        if (clonedEdges.length > 0) {
          setEdges((current) => [...current, ...clonedEdges]);
        }
        setHasSelection(true);
        markDirty();
        return;
      }
      if (key === "d") {
        const selectedNodes = nodesRef.current.filter((node) =>
          selectionRef.current.nodes.has(node.id),
        );
        if (selectedNodes.length === 0) {
          return;
        }
        event.preventDefault();
        const selectedIds = new Set(selectedNodes.map((node) => node.id));
        const internalEdges = edgesRef.current.filter(
          (edge) => selectedIds.has(edge.source) && selectedIds.has(edge.target),
        );
        const idMap = new Map<string, string>();
        const clonedNodes: CanvasFlowNode[] = selectedNodes.map((node) => {
          const nextId = createCanvasId(node.type ?? "note");
          idMap.set(node.id, nextId);
          return {
            ...node,
            id: nextId,
            position: {
              x: node.position.x + 28,
              y: node.position.y + 28,
            },
            data: { ...node.data },
            selected: true,
          };
        });
        const clonedEdges: Edge[] = internalEdges.flatMap((edge): Edge[] => {
          const source = idMap.get(edge.source);
          const target = idMap.get(edge.target);
          if (!source || !target) {
            return [];
          }
          return [
            {
              ...edge,
              id: createCanvasId("edge"),
              source,
              target,
              selected: false,
            },
          ];
        });
        const duplicatedIds = new Set(clonedNodes.map((node) => node.id));
        selectionRef.current = { nodes: duplicatedIds, edges: new Set() };
        setNodes((current) => [
          ...current.map((node) => (node.selected ? { ...node, selected: false } : node)),
          ...clonedNodes,
        ]);
        if (clonedEdges.length > 0) {
          setEdges((current) => [...current, ...clonedEdges]);
        }
        setHasSelection(true);
        markDirty();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, deleteSelection, enqueueSave, markDirty, requestCreate, setEdges, setNodes]);

  const retryPalette = useCallback(() => {
    setPaletteNonce((value) => value + 1);
  }, []);

  const fitCanvas = useCallback(() => {
    void flowInstanceRef.current?.fitView({ maxZoom: 1, padding: 0.2 });
  }, []);

  const duplicateNode = useCallback(
    (nodeId: string) => {
      const source = nodesRef.current.find((node) => node.id === nodeId);
      if (!source) {
        return;
      }
      const next: CanvasFlowNode = {
        ...source,
        id: createCanvasId(source.type ?? "note"),
        position: {
          x: source.position.x + 28,
          y: source.position.y + 28,
        },
        data: { ...source.data },
        selected: false,
      };
      setNodes((current) => [...current, next]);
      markDirty();
    },
    [markDirty, setNodes],
  );

  const deleteNode = useCallback(
    (nodeId: string) => {
      setNodes((current) => current.filter((node) => node.id !== nodeId));
      setEdges((current) =>
        current.filter(
          (edge) => edge.source !== nodeId && edge.target !== nodeId,
        ),
      );
      selectionRef.current = {
        nodes: new Set(
          [...selectionRef.current.nodes].filter((id) => id !== nodeId),
        ),
        edges: new Set(selectionRef.current.edges),
      };
      setHasSelection(
        selectionRef.current.nodes.size > 0 ||
          selectionRef.current.edges.size > 0,
      );
      markDirty();
    },
    [markDirty, setEdges, setNodes],
  );

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const handleNodeContextMenu = useCallback(
    (event: ReactMouseEvent, node: CanvasFlowNode) => {
      event.preventDefault();
      setContextMenu({
        kind: "node",
        x: event.clientX,
        y: event.clientY,
        nodeId: node.id,
      });
    },
    [],
  );

  const handlePaneContextMenu = useCallback(
    (event: ReactMouseEvent | MouseEvent) => {
      event.preventDefault();
      setContextMenu({
        kind: "pane",
        x: event.clientX,
        y: event.clientY,
      });
    },
    [],
  );

  const contextMenuConfig = (() => {
    if (!contextMenu) {
      return null;
    }
    if (contextMenu.kind === "node") {
      const node = nodes.find((candidate) => candidate.id === contextMenu.nodeId);
      const items: ContextMenuItem[] = [];
      if (node?.type === "note" || node?.type === "drawing") {
        items.push({
          id: "open",
          label: t("common.open"),
          icon: <ExternalLink aria-hidden="true" />,
          onSelect: () => openNode(contextMenu.nodeId),
        });
      }
      items.push({
        id: "duplicate",
        label: t("canvases.duplicate"),
        icon: <Copy aria-hidden="true" />,
        onSelect: () => duplicateNode(contextMenu.nodeId),
      });
      items.push({
        id: "delete",
        label: t("common.delete"),
        icon: <Trash2 aria-hidden="true" />,
        danger: true,
        onSelect: () => deleteNode(contextMenu.nodeId),
      });
      return { label: t("canvases.nodeMenuLabel"), items };
    }
    return {
      label: t("canvases.paneMenuLabel"),
      items: [
        {
          id: "add-note",
          label: t("canvases.addNote"),
          icon: <FileText aria-hidden="true" />,
          onSelect: () => setPaletteOpen(true),
        },
        {
          id: "add-drawing",
          label: t("canvases.addDrawing"),
          icon: <PenTool aria-hidden="true" />,
          onSelect: () => setPaletteOpen(true),
        },
        {
          id: "add-text",
          label: t("canvases.addTextCard"),
          icon: <Type aria-hidden="true" />,
          onSelect: addTextCard,
        },
        {
          id: "fit-view",
          label: t("canvases.fitView"),
          icon: <Maximize2 aria-hidden="true" />,
          onSelect: fitCanvas,
        },
      ] satisfies ContextMenuItem[],
    };
  })();

  return (
    <main className={styles.workspace}>
      <h1 className="srOnly">{vault.name}</h1>
      <div className={styles.body}>
        <button
          type="button"
          className={cx(styles.backdrop, listPanelOpen && styles.backdropVisible)}
          aria-label={t("canvases.closeList")}
          tabIndex={listPanelOpen ? 0 : -1}
          onClick={() => setListPanelOpen(false)}
        />
        {listPanelOpen ? (
        <DocumentListPanel
          title={t("canvases.title")}
          countLabel={t("canvases.count", { count: canvases.length })}
          newLabel={t("canvases.new")}
          listLabel={t("canvases.listLabel")}
          loadingLabel={t("canvases.loadingList")}
          emptyTitle={t("canvases.emptyListTitle")}
          emptyBody={t("canvases.emptyListBody")}
          icon={<LayoutDashboard aria-hidden="true" />}
          items={canvases}
          loading={listLoading}
          errorKey={listError}
          selectedPath={selectedPath}
          onSelect={(path, title) => {
            void selectCanvas(path, title);
          }}
          onNew={() => {
            setCreateFolderTarget(null);
            void requestCreate();
          }}
          onRename={(item) => setRenameTarget(item)}
          onDelete={requestDeleteCanvas}
          onDuplicateItem={(item, folder) => {
            void handleDuplicateCanvas(item, folder);
          }}
          onRetry={() => {
            void loadCanvases();
          }}
          open={listPanelOpen}
          rootDirectory="canvases"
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
            void handleMoveCanvas(path, destinationFolder);
          }}
        />
        ) : null}

        <section className={styles.editorPane} aria-label={t("canvases.editorLabel")}>
          <header className={styles.documentHeader}>
            <div className={styles.listToggle}>
              <IconButton
                label={t("canvases.showList")}
                icon={<PanelLeft aria-hidden="true" />}
                size="sm"
                aria-pressed={listPanelOpen}
                onClick={() => setListPanelOpen((value) => !value)}
              />
            </div>
            <div className={styles.documentHeading}>
              <span className={styles.crumb}>{t("canvases.title")}</span>
              <span className={styles.crumbSep} aria-hidden="true">
                /
              </span>
              {activeCanvas ? (
                <h2 title={activeCanvas.path}>
                  {activeTitle || t("documents.untitled")}
                </h2>
              ) : (
                <span className={styles.crumb}>{t("canvases.selectTitle")}</span>
              )}
            </div>
            {activeCanvas ? (
              <div className={styles.documentActions}>
                <DocumentSaveIndicator
                  status={saveStatus}
                  errorKey={saveErrorKey}
                  onReload={() => {
                    void reloadActive();
                  }}
                  onOverwrite={handleOverwrite}
                />
                <IconButton
                  label={t("canvases.save")}
                  icon={<Save aria-hidden="true" />}
                  size="sm"
                  onClick={handleManualSave}
                  disabled={saveStatus === "saving"}
                />
                <IconButton
                  label={t("canvases.palette")}
                  icon={<LayoutDashboard aria-hidden="true" />}
                  size="sm"
                  aria-pressed={paletteOpen}
                  onClick={() => setPaletteOpen((value) => !value)}
                />
                <IconButton
                  label={t("canvases.deleteSelection")}
                  icon={<Eraser aria-hidden="true" />}
                  size="sm"
                  onClick={deleteSelection}
                  disabled={!hasSelection}
                />
                <IconButton
                  label={t("canvases.delete")}
                  icon={<Trash2 aria-hidden="true" />}
                  size="sm"
                  tone="danger"
                  onClick={() => setDeleteOpen(true)}
                />
              </div>
            ) : null}
          </header>
          {blockedSwitch && activeCanvas ? (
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

          {activeCanvas ? (
              <div className={styles.editorBody}>
                {sceneLoading ? (
                  <div className={styles.editorState} role="status">
                    <LoaderCircle className={styles.spinner} aria-hidden="true" />
                    <span>{t("canvases.loading")}</span>
                  </div>
                ) : sceneError ? (
                  <div className={styles.editorState} role="alert">
                    <AlertTriangle aria-hidden="true" />
                    <strong>{t("canvases.loadError")}</strong>
                    <span>{t(`errors.${sceneError}`)}</span>
                    <Button variant="secondary" size="sm" onClick={retryScene}>
                      {t("common.retry")}
                    </Button>
                  </div>
                ) : (
                  <CanvasNodeActionsContext.Provider value={nodeActions}>
                    <div className={styles.flowArea}>
                      <TextNodeChangeContext.Provider value={updateTextNode}>
                        <ReactFlow
                          key={sceneNonce}
                          nodes={nodes}
                          edges={edges}
                          nodeTypes={nodeTypes}
                          onNodesChange={handleNodesChange}
                          onEdgesChange={handleEdgesChange}
                          onConnect={handleConnect}
                          onNodeDoubleClick={(_event, node) => openNode(node.id)}
                          onNodeContextMenu={handleNodeContextMenu}
                          onPaneContextMenu={handlePaneContextMenu}
                          onEdgeDoubleClick={(_event, edge) => deleteEdge(edge.id)}
                          onSelectionChange={handleSelectionChange}
                          onInit={(instance) => {
                            flowInstanceRef.current = instance;
                          }}
                          connectionMode={ConnectionMode.Loose}
                          proOptions={{ hideAttribution: true }}
                          fitView
                          fitViewOptions={{ maxZoom: 1, padding: 0.2 }}
                          defaultViewport={{ x: 0, y: 0, zoom: 1 }}
                          minZoom={0.4}
                          maxZoom={2}
                          panOnDrag
                          zoomOnScroll
                          zoomOnPinch
                          zoomOnDoubleClick={false}
                          nodesDraggable
                          nodesConnectable
                          elementsSelectable
                          selectionOnDrag={false}
                          connectionRadius={28}
                          connectionLineStyle={{
                            stroke: "var(--action)",
                            strokeWidth: 2.4,
                          }}
                          deleteKeyCode={["Backspace", "Delete"]}
                          forceColorMode={theme}
                          ariaLabelConfig={ariaLabels}
                        >
                          <Background
                            variant={BackgroundVariant.Dots}
                            gap={22}
                            size={1.5}
                            color="var(--border-strong)"
                          />
                          <Controls
                            position="bottom-right"
                            showInteractive={false}
                          />
                        </ReactFlow>
                      </TextNodeChangeContext.Provider>

                      <div
                        className={styles.canvasToolbar}
                        role="toolbar"
                        aria-label={t("canvases.toolbarLabel")}
                      >
                        <button
                          type="button"
                          className={styles.toolButton}
                          onClick={() => setPaletteOpen(true)}
                        >
                          <FileText aria-hidden="true" />
                          <span>{t("canvases.addNote")}</span>
                        </button>
                        <button
                          type="button"
                          className={styles.toolButton}
                          onClick={() => setPaletteOpen(true)}
                        >
                          <PenTool aria-hidden="true" />
                          <span>{t("canvases.addDrawing")}</span>
                        </button>
                        <button
                          type="button"
                          className={styles.toolButton}
                          onClick={addTextCard}
                        >
                          <Type aria-hidden="true" />
                          <span>
                            {t("canvases.addTextCard", {
                              defaultValue: "Add text card",
                            })}
                          </span>
                        </button>
                        <button
                          type="button"
                          className={styles.toolButton}
                          onClick={fitCanvas}
                          disabled={nodes.length === 0}
                        >
                          <Maximize2 aria-hidden="true" />
                          <span>{t("canvases.fitView")}</span>
                        </button>
                        <span className={styles.zoomHelp}>
                          <MousePointer2 aria-hidden="true" />
                          {t("canvases.zoomHelp")}
                        </span>
                      </div>

                      {nodes.length === 0 ? (
                        <div className={styles.canvasEmpty}>
                          <div className={styles.canvasEmptyCard}>
                            <span
                              className={styles.canvasEmptyIcon}
                              aria-hidden="true"
                            >
                              <LayoutDashboard />
                            </span>
                            <h3>{t("canvases.emptyCanvasTitle")}</h3>
                            <p>{t("canvases.emptyCanvasBody")}</p>
                            <div className={styles.canvasEmptyActions}>
                              <Button
                                size="sm"
                                icon={<FileText aria-hidden="true" />}
                                onClick={() => setPaletteOpen(true)}
                              >
                                {t("canvases.addNote")}
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={<PenTool aria-hidden="true" />}
                                onClick={() => setPaletteOpen(true)}
                              >
                                {t("canvases.addDrawing")}
                              </Button>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                    {paletteOpen ? (
                      <aside
                        className={styles.palette}
                        aria-label={t("canvases.palette")}
                      >
                        <div className={styles.paletteHeader}>
                          <h3>{t("canvases.palette")}</h3>
                          <IconButton
                            label={t("common.close")}
                            icon={<X aria-hidden="true" />}
                            size="sm"
                            onClick={() => setPaletteOpen(false)}
                          />
                        </div>
                        <div className={styles.paletteBody}>
                          {paletteLoading ? (
                            <div className={styles.paletteFeedback} role="status">
                              <LoaderCircle
                                className={styles.spinner}
                                aria-hidden="true"
                              />
                              <span>{t("common.loading")}</span>
                            </div>
                          ) : paletteError ? (
                            <div
                              className={cx(styles.paletteFeedback, styles.error)}
                              role="alert"
                            >
                              <AlertTriangle aria-hidden="true" />
                              <span>{t(`errors.${paletteError}`)}</span>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={retryPalette}
                              >
                                {t("common.retry")}
                              </Button>
                            </div>
                          ) : (
                            <>
                              <PaletteSection
                                title={t("notes.title")}
                                emptyLabel={t("notes.emptyListTitle")}
                                items={paletteNotes}
                                addLabel={t("canvases.addNote")}
                                onAdd={addNote}
                              />
                              <PaletteSection
                                title={t("drawings.title")}
                                emptyLabel={t("drawings.emptyListTitle")}
                                items={paletteDrawings}
                                addLabel={t("canvases.addDrawing")}
                                onAdd={addDrawing}
                              />
                            </>
                          )}
                        </div>
                      </aside>
                    ) : null}
                  </CanvasNodeActionsContext.Provider>
                )}
              </div>
          ) : sceneLoading ? (
            <div className={styles.editorState} role="status">
              <LoaderCircle className={styles.spinner} aria-hidden="true" />
              <span>{t("canvases.loading")}</span>
            </div>
          ) : sceneError ? (
            <div className={styles.editorState} role="alert">
              <AlertTriangle aria-hidden="true" />
              <strong>{t("canvases.loadError")}</strong>
              <span>{t(`errors.${sceneError}`)}</span>
              <Button variant="secondary" size="sm" onClick={retryScene}>
                {t("common.retry")}
              </Button>
            </div>
          ) : (
            <section className={styles.hero} aria-labelledby="canvases-empty-title">
              <div className={styles.heroGlow} aria-hidden="true" />
              <span className={styles.heroIcon}>
                <Sparkles aria-hidden="true" />
              </span>
              <h2 id="canvases-empty-title">
                {canvases.length === 0
                  ? t("canvases.emptyListTitle")
                  : t("canvases.selectTitle")}
              </h2>
              <p>
                {canvases.length === 0
                  ? t("canvases.emptyListBody")
                  : t("canvases.selectBody")}
              </p>
              <div className={styles.actions}>
                <Button
                  icon={<LayoutDashboard aria-hidden="true" />}
                  onClick={() => {
                    void requestCreate();
                  }}
                >
                  {t("canvases.new")}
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
        title={t("canvases.createTitle")}
        description={t("canvases.createDescription")}
        fieldLabel={t("canvases.titleLabel")}
        placeholder={t("canvases.titlePlaceholder")}
        requiredMessage={t("canvases.titleRequired")}
        submitLabel={t("canvases.createAction")}
        onCreate={handleCreate}
      />
      <RenameDocumentDialog
        open={renameTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setRenameTarget(null);
          }
        }}
        title={t("canvases.renameTitle")}
        description={t("canvases.renameDescription")}
        fieldLabel={t("canvases.titleLabel")}
        placeholder={t("canvases.titlePlaceholder")}
        requiredMessage={t("canvases.titleRequired")}
        submitLabel={t("documents.renameConfirm")}
        initialValue={renameTarget?.title ?? ""}
        onRename={async (newTitle) => {
          if (!renameTarget) {
            return;
          }
          await handleRenameCanvas(renameTarget.path, newTitle);
        }}
      />
      <DeleteDocumentDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("canvases.deleteTitle")}
        description={t("documents.deleteDescription", {
          title: activeTitle || t("documents.untitled"),
        })}
        confirmLabel={t("canvases.deleteConfirm")}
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
        title={t("canvases.deleteTitle")}
        description={t("documents.deleteDescription", {
          title: pendingDelete?.title || t("documents.untitled"),
        })}
        confirmLabel={t("canvases.deleteConfirm")}
        onConfirm={handleDeletePending}
      />
      <CloseGuardDialog guard={closeGuard} />
      {contextMenu && contextMenuConfig ? (
        <FloatingContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          label={contextMenuConfig.label}
          items={contextMenuConfig.items}
          onClose={closeContextMenu}
        />
      ) : null}
    </main>
  );
});

interface PaletteSectionProps {
  title: string;
  emptyLabel: string;
  items: FileSummary[];
  addLabel: string;
  onAdd: (item: FileSummary) => void;
}

function PaletteSection({
  title,
  emptyLabel,
  items,
  addLabel,
  onAdd,
}: PaletteSectionProps) {
  return (
    <section className={styles.paletteSection} aria-label={title}>
      <h4>{title}</h4>
      {items.length === 0 ? (
        <p className={styles.paletteEmpty}>{emptyLabel}</p>
      ) : (
        <ul className={styles.paletteList}>
          {items.map((item) => (
            <li key={item.path}>
              <button
                type="button"
                className={styles.paletteItem}
                aria-label={`${addLabel}: ${item.title}`}
                title={item.path}
                onClick={() => onAdd(item)}
              >
                <span className={styles.paletteItemTitle}>{item.title}</span>
                <span className={styles.paletteItemPath}>{item.path}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

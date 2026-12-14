import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DocumentsModule from "@/shared/documents/documents";
import type { FileDocument, FileSummary } from "@/shared/documents/documents";
import type * as NotesModule from "@/features/notes/api/notes";
import type { NoteSummary } from "@/features/notes/api/notes";
import type * as TauriModule from "@/shared/lib/tauri";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import {
  parseCanvasScene,
  serializeCanvasScene,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type CanvasScene,
} from "@/features/canvas/lib/canvasScene";
import type * as CanvasSceneModule from "@/features/canvas/lib/canvasScene";
import {
  DrawingCanvasNode,
  NoteCanvasNode,
  TextCanvasNode,
} from "@/features/canvas/components/CanvasNodes";
import { CanvasWorkspace } from "@/features/canvas/CanvasWorkspace";

interface MockNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: Record<string, unknown>;
  [key: string]: unknown;
}

interface MockEdge {
  id: string;
  source: string;
  target: string;
  [key: string]: unknown;
}

interface MockFlowProps {
  nodes: MockNode[];
  edges: MockEdge[];
  children?: unknown;
  onSelectionChange?: (params: {
    nodes: Array<{ id: string }>;
    edges: Array<{ id: string }>;
  }) => void;
  onNodeDoubleClick?: (event: unknown, node: { id: string }) => void;
  onNodeContextMenu?: (event: MouseEvent, node: MockNode) => void;
  onPaneContextMenu?: (event: MouseEvent) => void;
  onConnect?: (connection: {
    source: string | null;
    target: string | null;
  }) => void;
  [key: string]: unknown;
}

interface MockChange {
  type?: string;
  id?: string;
  ids?: string[];
  item?: MockNode;
  position?: { x: number; y: number };
}

const flowMock = vi.hoisted(() => ({
  latest: null as MockFlowProps | null,
}));

const docsMock = vi.hoisted(() => ({
  listCanvases: vi.fn<() => Promise<FileSummary[]>>(),
  createCanvas: vi.fn<(title: string) => Promise<FileDocument>>(),
  readCanvas: vi.fn<(path: string) => Promise<FileDocument>>(),
  saveCanvas: vi.fn<
    (path: string, content: string, expectedMtime: number | null) => Promise<{
      mtime: number;
    }>
  >(),
  deleteCanvas: vi.fn<(path: string) => Promise<void>>(),
  renameCanvas: vi.fn<(oldPath: string, newPath: string) => Promise<FileDocument>>(),
  listDrawings: vi.fn<() => Promise<FileSummary[]>>(),
}));

const notesMock = vi.hoisted(() => ({
  listNotes: vi.fn<() => Promise<NoteSummary[]>>(),
}));

const canvasSceneMocks = vi.hoisted(() => ({
  parseCanvasSceneAsync: vi.fn<
    (content: string) => Promise<CanvasScene | null>
  >(),
  serializeCanvasSceneAsync: vi.fn<
    (
      nodes: readonly CanvasNodeRecord[],
      edges: readonly CanvasEdgeRecord[],
    ) => Promise<string>
  >(),
}));

const tauriState = vi.hoisted(() => ({ isTauri: true }));

vi.mock("@/shared/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof TauriModule>();

  return {
    ...actual,
    get isTauri() {
      return tauriState.isTauri;
    },
  };
});

vi.mock("@/features/canvas/lib/canvasScene", async (importOriginal) => {
  const actual = await importOriginal<typeof CanvasSceneModule>();

  return {
    ...actual,
    parseCanvasSceneAsync: canvasSceneMocks.parseCanvasSceneAsync,
    serializeCanvasSceneAsync: canvasSceneMocks.serializeCanvasSceneAsync,
  };
});

vi.mock("@/shared/documents/documents", async (importOriginal) => {
  const actual = await importOriginal<typeof DocumentsModule>();

  return {
    ...actual,
    canvasesApi: docsMock,
    drawingsApi: {
      ...actual.drawingsApi,
      listDrawings: docsMock.listDrawings,
    },
  };
});

vi.mock("@/features/notes/api/notes", async (importOriginal) => {
  const actual = await importOriginal<typeof NotesModule>();

  return {
    ...actual,
    notesApi: notesMock,
  };
});

vi.mock("@xyflow/react", async () => {
  const React = await import("react");

  function changesList(changes: unknown): MockChange[] {
    const candidate = changes as { toArray?: () => MockChange[] } | undefined;
    if (candidate && typeof candidate.toArray === "function") {
      return candidate.toArray();
    }
    return Array.isArray(changes) ? (changes as MockChange[]) : [];
  }

  function applyNodeChanges(changes: unknown, nodes: MockNode[]): MockNode[] {
    let next = nodes;
    for (const change of changesList(changes)) {
      if (change.type === "add" && change.item) {
        next = [...next, change.item];
      } else if (change.type === "remove") {
        const ids = new Set(change.ids ?? (change.id ? [change.id] : []));
        next = next.filter((node) => !ids.has(node.id));
      } else if (change.type === "position" && change.id && change.position) {
        next = next.map((node) =>
          node.id === change.id
            ? { ...node, position: change.position ?? node.position }
            : node,
        );
      } else if (change.type === "replace" && change.item) {
        next = next.map((node) =>
          node.id === change.item?.id ? (change.item ?? node) : node,
        );
      }
    }
    return next;
  }

  function applyEdgeChanges(changes: unknown, edges: MockEdge[]): MockEdge[] {
    let next = edges;
    for (const change of changesList(changes)) {
      if (change.type === "add" && change.item) {
        next = [...next, change.item as unknown as MockEdge];
      } else if (change.type === "remove") {
        const ids = new Set(change.ids ?? (change.id ? [change.id] : []));
        next = next.filter((edge) => !ids.has(edge.id));
      }
    }
    return next;
  }

  function useNodesState(initial: MockNode[]) {
    const [nodes, setNodes] = React.useState<MockNode[]>(initial);
    const onNodesChange = React.useCallback((changes: unknown) => {
      setNodes((current) => applyNodeChanges(changes, current));
    }, []);
    return [nodes, setNodes, onNodesChange] as const;
  }

  function useEdgesState(initial: MockEdge[]) {
    const [edges, setEdges] = React.useState<MockEdge[]>(initial);
    const onEdgesChange = React.useCallback((changes: unknown) => {
      setEdges((current) => applyEdgeChanges(changes, current));
    }, []);
    return [edges, setEdges, onEdgesChange] as const;
  }

  function ReactFlow(props: MockFlowProps) {
    flowMock.latest = props;
    return React.createElement(
      "div",
      { "data-testid": "mock-flow" },
      React.createElement("div", {
        "data-testid": "mock-pane",
        onContextMenu: (event: {
          nativeEvent: MouseEvent;
          stopPropagation: () => void;
        }) => {
          event.stopPropagation();
          props.onPaneContextMenu?.(event.nativeEvent);
        },
      }),
      React.createElement(
        "div",
        { "data-testid": "mock-nodes" },
        props.nodes.map((node) =>
          React.createElement(
            "div",
            {
              key: node.id,
              "data-testid": `flow-node-${node.id}`,
              onContextMenu: (event: {
                nativeEvent: MouseEvent;
                stopPropagation: () => void;
              }) => {
                event.stopPropagation();
                props.onNodeContextMenu?.(event.nativeEvent, node);
              },
            },
            typeof node.data.label === "string" ? node.data.label : node.id,
          ),
        ),
      ),
      React.createElement(
        "div",
        { "data-testid": "mock-edges" },
        props.edges.map((edge) =>
          React.createElement("span", {
            key: edge.id,
            "data-testid": `flow-edge-${edge.id}`,
          }),
        ),
      ),
      props.children as React.ReactNode,
    );
  }

  function Handle(props: { type?: string; position?: string }) {
    return React.createElement("div", {
      "data-testid": `handle-${props.type ?? "unknown"}-${props.position ?? "unknown"}`,
    });
  }

  return {
    ReactFlow,
    Background: () => null,
    BackgroundVariant: { Dots: "dots" },
    Controls: () => null,
    Handle,
    Position: {
      Top: "top",
      Right: "right",
      Bottom: "bottom",
      Left: "left",
    },
    ConnectionMode: {
      Strict: "strict",
      Loose: "loose",
    },
    addEdge: (edge: MockEdge, edges: MockEdge[]) => [...edges, edge],
    useNodesState,
    useEdgesState,
  };
});

const NODE_WIDTH_FOR_TEST = 264;
const NODE_HEIGHT_FOR_TEST = 122;

const vault: VaultSummary = {
  id: "vault-1",
  name: "Product notes",
  path: "/home/souris/Vaults/Product",
  lastOpenedAt: "2026-01-15T10:00:00.000Z",
};

const scene = {
  version: 1,
  nodes: [
    {
      id: "note_1",
      type: "note",
      position: { x: 10, y: 20 },
      data: {
        label: "Alpha note",
        title: "Alpha note",
        path: "notes/alpha.md",
      },
    },
    {
      id: "drawing_1",
      type: "drawing",
      position: { x: 100, y: 200 },
      data: {
        label: "Sketch",
        title: "Sketch",
        path: "drawings/sketch.excalidraw",
      },
    },
  ],
  edges: [{ id: "edge_1", source: "note_1", target: "drawing_1" }],
};

const alpha: FileDocument = {
  path: "canvases/alpha.canvas.json",
  title: "Alpha",
  content: JSON.stringify(scene),
  mtime: 20,
};

const alphaSummary: FileSummary = {
  path: alpha.path,
  title: alpha.title,
  mtime: alpha.mtime,
};

const created: FileDocument = {
  path: "canvases/board.canvas.json",
  title: "Board",
  content: JSON.stringify({ nodes: [], edges: [] }),
  mtime: 30,
};

const notes: NoteSummary[] = [
  { path: "notes/alpha.md", title: "Alpha note", mtime: 1 },
];

const drawings: FileSummary[] = [
  { path: "drawings/sketch.excalidraw", title: "Sketch", mtime: 2 },
];

function renderWorkspace(
  props: Partial<{
    onOpenNote: (path: string, title: string) => void;
    onOpenDrawing: (path: string, title: string) => void;
  }> = {},
) {
  return render(<CanvasWorkspace vault={vault} {...props} />);
}

function listPanel(): HTMLElement {
  return screen.getByRole("complementary", { name: i18n.t("canvases.title") });
}

async function showCanvasList(
  user: ReturnType<typeof userEvent.setup>,
): Promise<HTMLElement> {
  if (
    !screen.queryByRole("complementary", { name: i18n.t("canvases.title") })
  ) {
    await user.click(
      screen.getByRole("button", { name: i18n.t("canvases.showList") }),
    );
  }
  return screen.findByRole("complementary", { name: i18n.t("canvases.title") });
}

async function openCanvas(
  user: ReturnType<typeof userEvent.setup>,
  title = "Alpha",
): Promise<void> {
  const panel = await showCanvasList(user);
  const list = await within(panel).findByRole("list", {
    name: i18n.t("canvases.listLabel"),
  });
  await user.click(within(list).getByRole("button", { name: new RegExp(title) }));
  await screen.findByRole("heading", { level: 2, name: title });
  await screen.findByTestId("mock-flow");
}

function latestSave(): { path: string; content: string; mtime: number | null } {
  const call = docsMock.saveCanvas.mock.calls.at(-1);
  if (!call) {
    throw new Error("saveCanvas has not been called");
  }
  return { path: call[0], content: call[1], mtime: call[2] };
}

beforeEach(async () => {
  flowMock.latest = null;
  docsMock.listCanvases.mockReset();
  docsMock.createCanvas.mockReset();
  docsMock.readCanvas.mockReset();
  docsMock.saveCanvas.mockReset();
  docsMock.deleteCanvas.mockReset();
  docsMock.renameCanvas.mockReset();
  docsMock.listDrawings.mockReset();
  notesMock.listNotes.mockReset();
  canvasSceneMocks.parseCanvasSceneAsync.mockReset();
  canvasSceneMocks.serializeCanvasSceneAsync.mockReset();
  tauriState.isTauri = true;

  canvasSceneMocks.parseCanvasSceneAsync.mockImplementation(
    async (content) => parseCanvasScene(content),
  );
  canvasSceneMocks.serializeCanvasSceneAsync.mockImplementation(
    async (nodes, edges) => serializeCanvasScene(nodes, edges),
  );

  docsMock.listCanvases.mockResolvedValue([alphaSummary]);
  docsMock.createCanvas.mockResolvedValue(created);
  docsMock.readCanvas.mockResolvedValue(alpha);
  docsMock.saveCanvas.mockResolvedValue({ mtime: 21 });
  docsMock.deleteCanvas.mockResolvedValue(undefined);
  docsMock.renameCanvas.mockImplementation(async (_oldPath, newPath) => ({
    ...alpha,
    path: newPath,
    title: newPath.split("/").pop()?.replace(/\.canvas\.json$/, "") || alpha.title,
    mtime: 25,
  }));
  docsMock.listDrawings.mockResolvedValue(drawings);
  notesMock.listNotes.mockResolvedValue(notes);

  localStorage.clear();
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
  localStorage.clear();
});

describe("CanvasWorkspace", () => {
  it("shows the loading state, canvas list, and empty selection hero", async () => {
    const user = userEvent.setup();
    let resolveList: ((value: FileSummary[]) => void) | undefined;
    docsMock.listCanvases.mockReturnValueOnce(
      new Promise<FileSummary[]>((resolve) => {
        resolveList = resolve;
      }),
    );

    renderWorkspace();

    const panel = await showCanvasList(user);
    expect(within(panel).getByText("Loading canvases…")).toBeInTheDocument();
    act(() => {
      resolveList?.([alphaSummary]);
    });

    const list = await within(panel).findByRole("list", { name: "Canvases" });
    expect(within(list).getByRole("button", { name: /Alpha/ })).toBeInTheDocument();
    expect(screen.getByText("1 canvas")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Select a canvas" }),
    ).toBeInTheDocument();
  });

  it("keeps the canvas list collapsed on desktop and toggles it from the topbar", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await waitFor(() => {
      expect(docsMock.listCanvases).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByRole("complementary", { name: "Canvases" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Canvases" }),
    ).not.toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show canvas list" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await user.click(toggle);

    const panel = await screen.findByRole("complementary", { name: "Canvases" });
    expect(
      within(panel).getByRole("list", { name: "Canvases" }),
    ).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the empty-vault state when there are no canvases", async () => {
    const user = userEvent.setup();
    docsMock.listCanvases.mockResolvedValueOnce([]);
    renderWorkspace();

    expect(
      await screen.findByRole("heading", { level: 2, name: "No canvases yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("Create your first canvas to connect notes and drawings."),
    ).toHaveLength(1);
    expect(screen.queryByText("0 canvases")).not.toBeInTheDocument();

    const panel = await showCanvasList(user);
    expect(await within(panel).findByText("0 canvases")).toBeInTheDocument();
  });

  it("shows a list error and retries", async () => {
    const user = userEvent.setup();
    docsMock.listCanvases.mockRejectedValueOnce("io_error");
    renderWorkspace();

    await showCanvasList(user);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The note could not be read or written.");

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    const list = await screen.findByRole("list", { name: "Canvases" });
    expect(within(list).getByRole("button", { name: /Alpha/ })).toBeInTheDocument();
    expect(docsMock.listCanvases).toHaveBeenCalledTimes(2);
  });

  it("opens a canvas and renders its filtered nodes and edges", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await openCanvas(user);

    expect(docsMock.readCanvas).toHaveBeenCalledWith(alpha.path);
    expect(screen.getByTestId("flow-node-note_1")).toHaveTextContent("Alpha note");
    expect(screen.getByTestId("flow-node-drawing_1")).toHaveTextContent("Sketch");
    expect(screen.getByTestId("flow-edge-edge_1")).toBeInTheDocument();
    expect(screen.getByText("Saved")).toBeInTheDocument();
    await showCanvasList(user);
    expect(
      within(listPanel()).getByRole("button", { name: /Alpha/ }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("recovers from invalid canvas content with retry", async () => {
    const user = userEvent.setup();
    docsMock.readCanvas.mockResolvedValueOnce({ ...alpha, content: "{not json" });
    renderWorkspace();

    const panel = await showCanvasList(user);
    const list = await within(panel).findByRole("list", { name: "Canvases" });
    await user.click(within(list).getByRole("button", { name: /Alpha/ }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not open canvas");
    expect(alert).toHaveTextContent("The file content is not valid.");

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("mock-flow")).toBeInTheDocument();
    expect(screen.getByTestId("flow-node-note_1")).toBeInTheDocument();
    expect(docsMock.readCanvas).toHaveBeenCalledTimes(2);
  });

  it("creates a canvas from the dialog and opens it", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await showCanvasList(user);
    await user.click(
      within(listPanel()).getByRole("button", { name: "New canvas" }),
    );

    const dialog = await screen.findByRole("dialog", { name: "Create canvas" });
    await user.click(
      within(dialog).getByRole("button", { name: "Create canvas" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Enter a title for the canvas.",
    );

    await user.type(within(dialog).getByLabelText("Title"), "Board");
    await user.click(
      within(dialog).getByRole("button", { name: "Create canvas" }),
    );

    await waitFor(() => {
      expect(docsMock.createCanvas).toHaveBeenCalledWith("Board");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Board" }),
    ).toBeInTheDocument();
    expect(await screen.findByTestId("mock-flow")).toBeInTheDocument();
    expect(screen.getByTestId("mock-nodes")).toBeEmptyDOMElement();
    await showCanvasList(user);
    expect(
      within(listPanel()).getByRole("button", { name: /Board/ }),
    ).toBeInTheDocument();
  });

  it("adds notes and drawings from the palette and autosaves them", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    await user.click(screen.getByRole("button", { name: "Add to canvas" }));
    const palette = await screen.findByRole("complementary", {
      name: "Add to canvas",
    });
    await user.click(
      within(palette).getByRole("button", { name: "Add note: Alpha note" }),
    );
    await user.click(
      within(palette).getByRole("button", { name: "Add drawing: Sketch" }),
    );

    expect(screen.getByTestId("mock-nodes")).toHaveTextContent("Alpha note");
    expect(screen.getByTestId("mock-nodes")).toHaveTextContent("Sketch");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    await waitFor(
      () => {
        expect(docsMock.saveCanvas).toHaveBeenCalled();
      },
      { timeout: 2500 },
    );

    const saved = latestSave();
    expect(saved.path).toBe(alpha.path);
    expect(saved.mtime).toBe(alpha.mtime);
    const parsed = JSON.parse(saved.content) as {
      version: number;
      nodes: Array<{ data: { path?: string } }>;
      edges: Array<{ id: string }>;
    };
    expect(parsed.version).toBe(1);
    expect(parsed.nodes).toHaveLength(4);
    expect(parsed.nodes.map((node) => node.data.path)).toEqual(
      expect.arrayContaining([
        "notes/alpha.md",
        "drawings/sketch.excalidraw",
      ]),
    );
    expect(parsed.edges).toHaveLength(1);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("saves immediately with Ctrl+S", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    await user.click(screen.getByRole("button", { name: "Add to canvas" }));
    const palette = await screen.findByRole("complementary", {
      name: "Add to canvas",
    });
    await user.click(
      within(palette).getByRole("button", { name: "Add note: Alpha note" }),
    );

    await user.keyboard("{Control>}s{/Control}");

    await waitFor(() => {
      expect(docsMock.saveCanvas).toHaveBeenCalled();
    });
    expect(latestSave().path).toBe(alpha.path);
  });

  it("shows a content conflict and overwrites on request", async () => {
    const user = userEvent.setup();
    docsMock.saveCanvas.mockRejectedValueOnce("content_conflict");
    renderWorkspace();
    await openCanvas(user);

    await user.click(screen.getByRole("button", { name: "Add to canvas" }));
    const palette = await screen.findByRole("complementary", {
      name: "Add to canvas",
    });
    await user.click(
      within(palette).getByRole("button", { name: "Add note: Alpha note" }),
    );
    await user.click(screen.getByRole("button", { name: "Save canvas" }));

    expect(
      await screen.findByText("Content conflict", {}, { timeout: 2500 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Overwrite" })).toBeInTheDocument();

    docsMock.saveCanvas.mockResolvedValueOnce({ mtime: 22 });
    await user.click(screen.getByRole("button", { name: "Overwrite" }));

    await waitFor(() => {
      expect(docsMock.saveCanvas).toHaveBeenLastCalledWith(
        alpha.path,
        expect.any(String),
        null,
      );
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("deletes selected nodes and their connected edges", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    const deleteSelection = screen.getByRole("button", {
      name: "Delete selected nodes and edges",
    });
    expect(deleteSelection).toBeDisabled();

    act(() => {
      flowMock.latest?.onSelectionChange?.({
        nodes: [{ id: "note_1" }],
        edges: [],
      });
    });

    await waitFor(() => {
      expect(deleteSelection).toBeEnabled();
    });
    await user.click(deleteSelection);

    expect(screen.queryByTestId("flow-node-note_1")).not.toBeInTheDocument();
    expect(screen.getByTestId("flow-node-drawing_1")).toBeInTheDocument();
    expect(screen.queryByTestId("flow-edge-edge_1")).not.toBeInTheDocument();

    await waitFor(
      () => {
        expect(docsMock.saveCanvas).toHaveBeenCalled();
      },
      { timeout: 2500 },
    );

    const parsed = JSON.parse(latestSave().content) as {
      nodes: Array<{ id: string }>;
      edges: Array<{ id: string }>;
    };
    expect(parsed.nodes.map((node) => node.id)).toEqual(["drawing_1"]);
    expect(parsed.edges).toEqual([]);
  });

  it("opens note and drawing nodes through the provided handlers", async () => {
    const user = userEvent.setup();
    const onOpenNote = vi.fn();
    const onOpenDrawing = vi.fn();
    renderWorkspace({ onOpenNote, onOpenDrawing });
    await openCanvas(user);

    act(() => {
      flowMock.latest?.onNodeDoubleClick?.({}, { id: "note_1" });
    });
    await waitFor(() => {
      expect(onOpenNote).toHaveBeenCalledWith("notes/alpha.md", "Alpha note");
    });

    act(() => {
      flowMock.latest?.onNodeDoubleClick?.({}, { id: "drawing_1" });
    });
    await waitFor(() => {
      expect(onOpenDrawing).toHaveBeenCalledWith(
        "drawings/sketch.excalidraw",
        "Sketch",
      );
    });
  });

  it("deletes the canvas after confirmation", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    await user.click(screen.getByRole("button", { name: "Delete canvas" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete canvas?" });
    expect(dialog).toHaveAccessibleDescription(
      "“Alpha” will be permanently deleted from your vault.",
    );

    await user.click(within(dialog).getByRole("button", { name: "Delete canvas" }));

    await waitFor(() => {
      expect(docsMock.deleteCanvas).toHaveBeenCalledWith(alpha.path);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: /Alpha/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "No canvases yet" }),
    ).toBeInTheDocument();
  });

  it("renders the canvas workspace in Spanish", async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage("es");
    renderWorkspace();

    const panel = await showCanvasList(user);
    expect(
      within(panel).getByRole("button", { name: "Nuevo lienzo" }),
    ).toBeInTheDocument();

    const list = within(panel).getByRole("list", { name: "Lienzos" });
    await user.click(within(list).getByRole("button", { name: /Alpha/ }));

    expect(await screen.findByText("Guardado")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Editor de lienzo" }),
    ).toBeInTheDocument();
  });

  it("renders four connection handles on every card side", () => {
    const nodeProps = {
      id: "node-1",
      type: "note",
      data: { label: "Alpha", title: "Alpha", path: "notes/alpha.md" },
      selected: false,
      isConnectable: true,
      positionAbsoluteX: 0,
      positionAbsoluteY: 0,
      zIndex: 0,
      dragging: false,
      draggable: true,
      selectable: true,
      deletable: true,
      sourcePosition: "right",
      targetPosition: "left",
      width: NODE_WIDTH_FOR_TEST,
      height: NODE_HEIGHT_FOR_TEST,
    };

    function handleSides(): string[] {
      return screen
        .getAllByTestId(/^handle-/)
        .map((handle) => handle.getAttribute("data-testid")?.split("-").at(-1) ?? "")
        .sort();
    }

    const note = render(
      <NoteCanvasNode
        {...(nodeProps as unknown as Parameters<typeof NoteCanvasNode>[0])}
      />,
    );
    expect(handleSides()).toEqual(["bottom", "left", "right", "top"]);
    note.unmount();

    render(
      <DrawingCanvasNode
        {...(nodeProps as unknown as Parameters<typeof DrawingCanvasNode>[0])}
      />,
    );
    expect(handleSides()).toEqual(["bottom", "left", "right", "top"]);
  });

  it("declares every connection handle as a source so links can start on any side", () => {
    const nodeProps = {
      id: "node-1",
      type: "note",
      data: { label: "Alpha", title: "Alpha", path: "notes/alpha.md" },
      selected: false,
      isConnectable: true,
      positionAbsoluteX: 0,
      positionAbsoluteY: 0,
      zIndex: 0,
      dragging: false,
      draggable: true,
      selectable: true,
      deletable: true,
      sourcePosition: "right",
      targetPosition: "left",
      width: NODE_WIDTH_FOR_TEST,
      height: NODE_HEIGHT_FOR_TEST,
    };
    const components: Array<typeof NoteCanvasNode> = [
      NoteCanvasNode,
      DrawingCanvasNode,
      TextCanvasNode,
    ];

    for (const Component of components) {
      const { unmount } = render(
        <Component
          {...(nodeProps as unknown as Parameters<typeof NoteCanvasNode>[0])}
        />,
      );
      const handles = screen
        .getAllByTestId(/^handle-/)
        .map((handle) => handle.getAttribute("data-testid"))
        .sort();
      expect(handles).toEqual([
        "handle-source-bottom",
        "handle-source-left",
        "handle-source-right",
        "handle-source-top",
      ]);
      unmount();
    }
  });

  it("routes canvas scene parsing and serialization through the Rust bridge in Tauri", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    await waitFor(() => {
      expect(canvasSceneMocks.parseCanvasSceneAsync).toHaveBeenCalledWith(
        alpha.content,
      );
    });

    await user.click(screen.getByRole("button", { name: "Add to canvas" }));
    const palette = await screen.findByRole("complementary", {
      name: "Add to canvas",
    });
    await user.click(
      within(palette).getByRole("button", { name: "Add note: Alpha note" }),
    );

    await waitFor(
      () => {
        expect(canvasSceneMocks.serializeCanvasSceneAsync).toHaveBeenCalled();
      },
      { timeout: 2500 },
    );
  });

  it("uses loose connections and creates text cards", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    expect(flowMock.latest?.connectionMode).toBe("loose");

    await user.click(screen.getByRole("button", { name: "Add text card" }));

    await waitFor(() => {
      expect(flowMock.latest?.nodes.some((node) => node.type === "text")).toBe(
        true,
      );
    });
  });

  it("configures ReactFlow with loose connections and a forgiving connection radius", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    expect(flowMock.latest?.connectionMode).toBe("loose");
    expect(flowMock.latest?.connectionRadius).toBe(28);
  });

  it("opens a custom node context menu and prevents the native menu", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    const node = screen.getByTestId("flow-node-note_1");
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 40,
    });
    fireEvent(node, event);

    expect(event.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: /^Open/ })).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: "Duplicate" }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /^Delete/ }),
    ).toBeInTheDocument();
  });

  it("opens a custom pane context menu and prevents the native menu", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    const pane = screen.getByTestId("mock-pane");
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 80,
      clientY: 90,
    });
    fireEvent(pane, event);

    expect(event.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("menu");
    expect(
      within(menu).getByRole("menuitem", { name: "Add note" }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: "Add drawing" }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: "Add text card" }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /^Fit (view|canvas to view)$/i }),
    ).toBeInTheDocument();
  });

  it("keeps selection deletion visually distinct from canvas deletion", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    const selectionDelete = screen.getByRole("button", {
      name: "Delete selected nodes and edges",
    });
    const canvasDelete = screen.getByRole("button", { name: "Delete canvas" });

    expect(selectionDelete.querySelector("svg")?.getAttribute("class") ?? "").not.toContain(
      "lucide-trash2",
    );
    expect(canvasDelete.querySelector("svg")?.getAttribute("class") ?? "").toContain(
      "lucide-trash2",
    );
  });

  it("renames a canvas via right-click context menu", async () => {
    const user = userEvent.setup();
    const renamed: FileDocument = {
      ...alpha,
      path: "canvases/roadmap.canvas.json",
      title: "Roadmap",
      mtime: 25,
    };
    docsMock.renameCanvas.mockResolvedValueOnce(renamed);

    renderWorkspace();
    await openCanvas(user);

    const list = within(listPanel()).getByRole("list", { name: "Canvases" });
    fireEvent.contextMenu(within(list).getByRole("button", { name: /Alpha/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));

    const dialog = await screen.findByRole("dialog", { name: "Rename canvas" });
    const input = within(dialog).getByLabelText("Title");
    expect(input).toHaveValue("Alpha");
    await user.clear(input);
    await user.type(input, "Roadmap");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    await waitFor(() => {
      expect(docsMock.renameCanvas).toHaveBeenCalledWith(
        "canvases/alpha.canvas.json",
        "canvases/roadmap.canvas.json",
      );
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Roadmap" }),
    ).toBeInTheDocument();
    expect(
      within(list).getByRole("button", { name: /Roadmap/ }),
    ).toBeInTheDocument();
  });

  it("renames the active canvas with F2", async () => {
    const user = userEvent.setup();
    const renamed: FileDocument = {
      ...alpha,
      path: "canvases/alpha-board.canvas.json",
      title: "Alpha board",
      mtime: 26,
    };
    docsMock.renameCanvas.mockResolvedValueOnce(renamed);

    renderWorkspace();
    await openCanvas(user);

    fireEvent.keyDown(window, { key: "F2" });

    const dialog = await screen.findByRole("dialog", { name: "Rename canvas" });
    const input = within(dialog).getByLabelText("Title");
    await user.clear(input);
    await user.type(input, "Alpha board");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    await waitFor(() => {
      expect(docsMock.renameCanvas).toHaveBeenCalledWith(
        "canvases/alpha.canvas.json",
        "canvases/alpha-board.canvas.json",
      );
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Alpha board" }),
    ).toBeInTheDocument();
  });

  it("deletes a canvas from the list panel via focused Delete key", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    const panel = await showCanvasList(user);
    const list = within(panel).getByRole("list", { name: "Canvases" });
    const alphaButton = within(list).getByRole("button", { name: /Alpha/ });
    alphaButton.focus();
    fireEvent.keyDown(alphaButton, { key: "Delete" });

    const dialog = await screen.findByRole("dialog", { name: "Delete canvas?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete canvas" }));

    await waitFor(() => {
      expect(docsMock.deleteCanvas).toHaveBeenCalledWith(alpha.path);
    });
  });

  it("supports Ctrl+A, Ctrl+D, and Ctrl+C/Ctrl+V on canvas nodes while ignoring inputs", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openCanvas(user);

    expect(flowMock.latest?.nodes.length).toBe(2);

    // Select all nodes with Ctrl+A, then duplicate with Ctrl+D
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.keyDown(window, { key: "d", ctrlKey: true });

    await waitFor(() => {
      expect(flowMock.latest?.nodes.length).toBe(4);
    });

    // Copy and paste with Ctrl+C and Ctrl+V
    fireEvent.keyDown(window, { key: "c", ctrlKey: true });
    fireEvent.keyDown(window, { key: "v", ctrlKey: true });

    await waitFor(() => {
      expect(flowMock.latest?.nodes.length).toBe(6);
    });

    // Does not fire while typing in an input
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "v", ctrlKey: true, bubbles: true });
    input.remove();

    expect(flowMock.latest?.nodes.length).toBe(6);
  });
});

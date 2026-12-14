import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DocumentsModule from "@/shared/documents/documents";
import type { FileDocument, FileSummary } from "@/shared/documents/documents";
import type * as TauriModule from "@/shared/lib/tauri";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import {
  parseDrawingScene,
  type ParsedDrawingScene,
} from "@/features/drawings/lib/drawingScene";
import type * as DrawingSceneModule from "@/features/drawings/lib/drawingScene";
import { DrawingsWorkspace } from "@/features/drawings/DrawingsWorkspace";

interface FakeEditorProps {
  title: string;
  initialData: { elements?: unknown[] };
  extras: Record<string, unknown>;
  theme: string;
  langCode: string;
  isCollaborating?: boolean;
  onPointerUpdate?: unknown;
  onUserFollow?: unknown;
  onChangeContent: (content: string) => void;
  onApiReady: (api: unknown) => void;
}

const editorMock = vi.hoisted(() => ({
  latest: null as FakeEditorProps | null,
  renderCount: 0,
}));

const docsMock = vi.hoisted(() => ({
  listDrawings: vi.fn<() => Promise<FileSummary[]>>(),
  createDrawing: vi.fn<(title: string) => Promise<FileDocument>>(),
  readDrawing: vi.fn<(path: string) => Promise<FileDocument>>(),
  saveDrawing: vi.fn<
    (path: string, content: string, expectedMtime: number | null) => Promise<{
      mtime: number;
    }>
  >(),
  deleteDrawing: vi.fn<(path: string) => Promise<void>>(),
  renameDrawing: vi.fn<(oldPath: string, newPath: string) => Promise<FileDocument>>(),
}));

const drawingSceneMocks = vi.hoisted(() => ({
  parseDrawingSceneAsync: vi.fn<
    (content: string) => Promise<ParsedDrawingScene | null>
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

vi.mock("@/features/drawings/lib/drawingScene", async (importOriginal) => {
  const actual = await importOriginal<typeof DrawingSceneModule>();

  return {
    ...actual,
    parseDrawingSceneAsync: drawingSceneMocks.parseDrawingSceneAsync,
  };
});

vi.mock("@/shared/documents/documents", async (importOriginal) => {
  const actual = await importOriginal<typeof DocumentsModule>();

  return {
    ...actual,
    drawingsApi: docsMock,
  };
});

vi.mock("@/features/drawings/components/DrawingEditor", async () => {
  const React = await import("react");

  function FakeDrawingEditor(props: FakeEditorProps) {
    editorMock.latest = props;
    editorMock.renderCount += 1;

    return React.createElement("div", {
      "data-testid": "fake-drawing-editor",
      "data-title": props.title,
      "data-theme": props.theme,
      "data-lang": props.langCode,
      "data-collaborating": String(Boolean(props.isCollaborating)),
      "data-elements": String((props.initialData.elements ?? []).length),
      "data-extras": JSON.stringify(props.extras),
    });
  }

  return { __esModule: true, default: FakeDrawingEditor };
});

const vault: VaultSummary = {
  id: "vault-1",
  name: "Product notes",
  path: "/home/souris/Vaults/Product",
  lastOpenedAt: "2026-01-15T10:00:00.000Z",
};

const alphaScene = {
  type: "excalidraw",
  version: 2,
  source: "sourisboard",
  elements: [
    { id: "rect-1", type: "rectangle", x: 10, y: 20 },
    { id: "text-1", type: "text", x: 30, y: 40 },
  ],
  appState: { viewBackgroundColor: "#ffffff" },
  files: {},
  customMeta: { board: "alpha" },
};

const betaScene = {
  ...alphaScene,
  elements: [{ id: "ellipse-1", type: "ellipse", x: 0, y: 0 }],
  customMeta: { board: "beta" },
};

const alpha: FileDocument = {
  path: "drawings/alpha.excalidraw",
  title: "Alpha",
  content: JSON.stringify(alphaScene),
  mtime: 10,
};

const beta: FileDocument = {
  path: "drawings/beta.excalidraw",
  title: "Beta",
  content: JSON.stringify(betaScene),
  mtime: 20,
};

const alphaSummary: FileSummary = {
  path: alpha.path,
  title: alpha.title,
  mtime: alpha.mtime,
};

const betaSummary: FileSummary = {
  path: beta.path,
  title: beta.title,
  mtime: beta.mtime,
};

const created: FileDocument = {
  path: "drawings/sketch.excalidraw",
  title: "Sketch",
  content: JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "sourisboard",
    elements: [],
    appState: {},
    files: {},
  }),
  mtime: 30,
};

function renderWorkspace() {
  return render(<DrawingsWorkspace vault={vault} />);
}

function listPanel(): HTMLElement {
  return screen.getByRole("complementary", { name: i18n.t("drawings.title") });
}

async function showDrawingList(
  user: ReturnType<typeof userEvent.setup>,
): Promise<HTMLElement> {
  if (
    !screen.queryByRole("complementary", { name: i18n.t("drawings.title") })
  ) {
    await user.click(
      screen.getByRole("button", { name: i18n.t("drawings.showList") }),
    );
  }
  return screen.findByRole("complementary", { name: i18n.t("drawings.title") });
}

async function openDrawing(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
): Promise<void> {
  const panel = await showDrawingList(user);
  const list = await within(panel).findByRole("list", {
    name: i18n.t("drawings.listLabel"),
  });
  await user.click(within(list).getByRole("button", { name: new RegExp(title) }));
  await screen.findByRole("heading", { level: 2, name: title });
  await screen.findByTestId("fake-drawing-editor");
}

function emitEditorChange(content: string): void {
  act(() => {
    editorMock.latest?.onChangeContent(content);
  });
}

function editedScene(elementId: string): string {
  return JSON.stringify({
    ...alphaScene,
    elements: [...alphaScene.elements, { id: elementId, type: "diamond" }],
  });
}

beforeEach(async () => {
  editorMock.latest = null;
  editorMock.renderCount = 0;
  docsMock.listDrawings.mockReset();
  docsMock.createDrawing.mockReset();
  docsMock.readDrawing.mockReset();
  docsMock.saveDrawing.mockReset();
  docsMock.deleteDrawing.mockReset();
  docsMock.renameDrawing.mockReset();
  drawingSceneMocks.parseDrawingSceneAsync.mockReset();
  tauriState.isTauri = true;

  drawingSceneMocks.parseDrawingSceneAsync.mockImplementation(
    async (content) => parseDrawingScene(content),
  );

  docsMock.listDrawings.mockResolvedValue([alphaSummary, betaSummary]);
  docsMock.readDrawing.mockImplementation(async (path) =>
    path === beta.path ? beta : alpha,
  );
  docsMock.saveDrawing.mockResolvedValue({ mtime: 11 });
  docsMock.createDrawing.mockResolvedValue(created);
  docsMock.deleteDrawing.mockResolvedValue(undefined);
  docsMock.renameDrawing.mockImplementation(async (oldPath, newPath) => ({
    ...alpha,
    path: newPath,
    title: newPath.split("/").pop()?.replace(/\.excalidraw$/, "") || alpha.title,
    mtime: oldPath === alpha.path ? 12 : 22,
  }));

  localStorage.clear();
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
  localStorage.clear();
});

describe("DrawingsWorkspace", () => {
  it("shows the loading state and then the drawing list", async () => {
    const user = userEvent.setup();
    let resolveList: ((value: FileSummary[]) => void) | undefined;
    docsMock.listDrawings.mockReturnValueOnce(
      new Promise<FileSummary[]>((resolve) => {
        resolveList = resolve;
      }),
    );

    renderWorkspace();

    const panel = await showDrawingList(user);
    expect(within(panel).getByText("Loading drawings…")).toBeInTheDocument();

    act(() => {
      resolveList?.([alphaSummary, betaSummary]);
    });

    const list = await within(panel).findByRole("list", { name: "Drawings" });
    expect(within(list).getByRole("button", { name: /Alpha/ })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: /Beta/ })).toBeInTheDocument();
    expect(screen.getByText("2 drawings")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Select a drawing" }),
    ).toBeInTheDocument();
    expect(docsMock.listDrawings).toHaveBeenCalledTimes(1);
  });

  it("keeps the drawing list collapsed on desktop and toggles it from the topbar", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await waitFor(() => {
      expect(docsMock.listDrawings).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByRole("complementary", { name: "Drawings" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Drawings" }),
    ).not.toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show drawing list" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await user.click(toggle);

    const panel = await screen.findByRole("complementary", { name: "Drawings" });
    expect(
      within(panel).getByRole("list", { name: "Drawings" }),
    ).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the empty-vault state when there are no drawings", async () => {
    const user = userEvent.setup();
    docsMock.listDrawings.mockResolvedValueOnce([]);
    renderWorkspace();

    expect(
      await screen.findByRole("heading", { level: 2, name: "No drawings yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("Create your first drawing to start sketching."),
    ).toHaveLength(1);
    expect(screen.queryByText("0 drawings")).not.toBeInTheDocument();

    const panel = await showDrawingList(user);
    expect(
      await within(panel).findByText("0 drawings"),
    ).toBeInTheDocument();
  });

  it("shows a list error and retries", async () => {
    const user = userEvent.setup();
    docsMock.listDrawings.mockRejectedValueOnce("io_error");
    renderWorkspace();

    await showDrawingList(user);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The note could not be read or written.");

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    const list = await screen.findByRole("list", { name: "Drawings" });
    expect(within(list).getByRole("button", { name: /Alpha/ })).toBeInTheDocument();
    expect(docsMock.listDrawings).toHaveBeenCalledTimes(2);
  });

  it("opens a drawing, preserving the scene and unknown metadata", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await openDrawing(user, "Alpha");

    expect(docsMock.readDrawing).toHaveBeenCalledWith(alpha.path);
    expect(screen.getByTestId("fake-drawing-editor")).toHaveAttribute(
      "data-title",
      "Alpha",
    );
    expect(screen.getByTestId("fake-drawing-editor")).toHaveAttribute(
      "data-elements",
      "2",
    );
    expect(screen.getByTestId("fake-drawing-editor")).toHaveAttribute(
      "data-extras",
      JSON.stringify({ customMeta: { board: "alpha" } }),
    );
    expect(screen.getByText("Saved")).toBeInTheDocument();
    await showDrawingList(user);
    expect(
      within(listPanel()).getByRole("button", { name: /Alpha/ }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("routes drawing scene parsing through the Rust bridge in Tauri", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await openDrawing(user, "Alpha");

    await waitFor(() => {
      expect(drawingSceneMocks.parseDrawingSceneAsync).toHaveBeenCalledWith(
        alpha.content,
      );
    });
  });

  it("recovers from invalid document content with retry", async () => {
    const user = userEvent.setup();
    docsMock.readDrawing.mockResolvedValueOnce({
      ...alpha,
      content: "{not valid json",
    });
    renderWorkspace();

    const panel = await showDrawingList(user);
    const list = await within(panel).findByRole("list", { name: "Drawings" });
    await user.click(within(list).getByRole("button", { name: /Alpha/ }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not open drawing");
    expect(alert).toHaveTextContent("The file content is not valid.");
    expect(
      screen.getByRole("heading", { level: 2, name: "Alpha" }),
    ).toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("fake-drawing-editor")).toHaveAttribute(
      "data-elements",
      "2",
    );
    expect(docsMock.readDrawing).toHaveBeenCalledTimes(2);
  });

  it("creates a drawing from the dialog and opens it", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await showDrawingList(user);
    await user.click(
      within(listPanel()).getByRole("button", { name: "New drawing" }),
    );

    const dialog = await screen.findByRole("dialog", { name: "Create drawing" });
    await user.click(
      within(dialog).getByRole("button", { name: "Create drawing" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Enter a title for the drawing.",
    );

    await user.type(within(dialog).getByLabelText("Title"), "Sketch");
    await user.click(
      within(dialog).getByRole("button", { name: "Create drawing" }),
    );

    await waitFor(() => {
      expect(docsMock.createDrawing).toHaveBeenCalledWith("Sketch");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Sketch" }),
    ).toBeInTheDocument();
    expect(await screen.findByTestId("fake-drawing-editor")).toHaveAttribute(
      "data-elements",
      "0",
    );
    await showDrawingList(user);
    expect(
      within(listPanel()).getByRole("button", { name: /Sketch/ }),
    ).toBeInTheDocument();
  });

  it("shows a creation error and stays open", async () => {
    const user = userEvent.setup();
    docsMock.createDrawing.mockRejectedValueOnce("invalid_name");
    renderWorkspace();

    await showDrawingList(user);
    await user.click(
      within(listPanel()).getByRole("button", { name: "New drawing" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Create drawing" });
    await user.type(within(dialog).getByLabelText("Title"), "Bad/name");
    await user.click(
      within(dialog).getByRole("button", { name: "Create drawing" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "That name is not valid for a note.",
    );
    expect(screen.getByRole("dialog", { name: "Create drawing" })).toBeInTheDocument();
  });

  it("autosaves edits after the debounce", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openDrawing(user, "Alpha");

    const content = editedScene("diamond-1");
    emitEditorChange(content);

    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(docsMock.saveDrawing).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(docsMock.saveDrawing).toHaveBeenCalledWith(
          alpha.path,
          content,
          alpha.mtime,
        );
      },
      { timeout: 2500 },
    );
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("shows a content conflict, blocks switching, and overwrites on request", async () => {
    const user = userEvent.setup();
    docsMock.saveDrawing.mockRejectedValueOnce("content_conflict");
    renderWorkspace();
    await openDrawing(user, "Alpha");

    const content = editedScene("conflict-diamond");
    emitEditorChange(content);
    await user.click(screen.getByRole("button", { name: "Save drawing" }));

    expect(
      await screen.findByText("Content conflict", {}, { timeout: 2500 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Overwrite" })).toBeInTheDocument();

    const panel = await showDrawingList(user);
    const list = await within(panel).getByRole("list", { name: "Drawings" });
    await user.click(within(list).getByRole("button", { name: /Beta/ }));
    expect(
      await screen.findByText(
        "Couldn’t switch to “Beta” because the current file has a content conflict. Use Reload or Overwrite, then try again.",
      ),
    ).toBeInTheDocument();
    expect(docsMock.readDrawing).not.toHaveBeenCalledWith(beta.path);

    docsMock.saveDrawing.mockResolvedValueOnce({ mtime: 13 });
    await user.click(screen.getByRole("button", { name: "Overwrite" }));

    await waitFor(() => {
      expect(docsMock.saveDrawing).toHaveBeenLastCalledWith(
        alpha.path,
        content,
        null,
      );
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("reloads the disk version after a conflict", async () => {
    const user = userEvent.setup();
    docsMock.saveDrawing.mockRejectedValueOnce("content_conflict");
    renderWorkspace();
    await openDrawing(user, "Alpha");

    emitEditorChange(editedScene("local-diamond"));
    await user.click(screen.getByRole("button", { name: "Save drawing" }));
    await screen.findByText("Content conflict", {}, { timeout: 2500 });

    docsMock.readDrawing.mockResolvedValueOnce({
      ...alpha,
      content: JSON.stringify({
        ...alphaScene,
        elements: [{ id: "disk-only", type: "rectangle" }],
      }),
      mtime: 14,
    });
    await user.click(screen.getByRole("button", { name: "Reload" }));

    await waitFor(() => {
      expect(screen.getByTestId("fake-drawing-editor")).toHaveAttribute(
        "data-elements",
        "1",
      );
    });
    expect(screen.queryByText("Content conflict")).not.toBeInTheDocument();
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("flushes pending edits before switching drawings", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openDrawing(user, "Alpha");

    const content = editedScene("flush-diamond");
    emitEditorChange(content);

    const panel = await showDrawingList(user);
    const list = await within(panel).getByRole("list", { name: "Drawings" });
    await user.click(within(list).getByRole("button", { name: /Beta/ }));

    await waitFor(() => {
      expect(docsMock.saveDrawing).toHaveBeenCalledWith(
        alpha.path,
        content,
        alpha.mtime,
      );
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Beta" }),
    ).toBeInTheDocument();
    expect(docsMock.readDrawing).toHaveBeenCalledWith(beta.path);

    const saveOrder = docsMock.saveDrawing.mock.invocationCallOrder[0];
    const betaReadIndex = docsMock.readDrawing.mock.calls.findIndex(
      ([path]) => path === beta.path,
    );
    expect(saveOrder).toBeLessThan(
      docsMock.readDrawing.mock.invocationCallOrder[betaReadIndex] ??
        Number.MAX_SAFE_INTEGER,
    );
  });

  it("saves pending edits and deletes the drawing after confirmation", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await openDrawing(user, "Alpha");

    const content = editedScene("delete-diamond");
    emitEditorChange(content);
    await user.click(screen.getByRole("button", { name: "Delete drawing" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Delete drawing?",
    });
    expect(dialog).toHaveAccessibleDescription(
      "“Alpha” will be permanently deleted from your vault.",
    );
    expect(
      within(dialog).getByText(
        "There are unsaved changes. They will be saved before the file is deleted.",
      ),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Delete drawing" }));

    await waitFor(() => {
      expect(docsMock.saveDrawing).toHaveBeenCalledWith(
        alpha.path,
        content,
        alpha.mtime,
      );
    });
    await waitFor(() => {
      expect(docsMock.deleteDrawing).toHaveBeenCalledWith(alpha.path);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: /Alpha/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Select a drawing" }),
    ).toBeInTheDocument();
  });

  it("keeps the drawing and shows the mapped error when deletion fails", async () => {
    const user = userEvent.setup();
    docsMock.deleteDrawing.mockRejectedValueOnce("permission_denied");
    renderWorkspace();
    await openDrawing(user, "Alpha");

    await user.click(screen.getByRole("button", { name: "Delete drawing" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Delete drawing?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Delete drawing" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "You do not have permission to access that folder.",
    );
    expect(screen.getByRole("dialog", { name: "Delete drawing?" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await showDrawingList(user);
    expect(
      within(listPanel()).getByRole("button", { name: /Alpha/ }),
    ).toBeInTheDocument();
  });

  it("renders the drawings workspace in Spanish", async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage("es");
    renderWorkspace();

    const panel = await showDrawingList(user);
    expect(
      within(panel).getByRole("button", { name: "Nuevo dibujo" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2 dibujos")).toBeInTheDocument();

    const list = within(panel).getByRole("list", { name: "Dibujos" });
    await user.click(within(list).getByRole("button", { name: /Alpha/ }));

    expect(await screen.findByText("Guardado")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Editor de dibujo" }),
    ).toBeInTheDocument();
  });

  it("renames a drawing via right-click context menu without remounting the editor", async () => {
    const user = userEvent.setup();
    const renamed: FileDocument = {
      ...alpha,
      path: "drawings/architecture.excalidraw",
      title: "Architecture",
      mtime: 15,
    };
    docsMock.renameDrawing.mockResolvedValueOnce(renamed);

    renderWorkspace();
    await openDrawing(user, "Alpha");
    const editorElement = screen.getByTestId("fake-drawing-editor");

    const panel = listPanel();
    const list = within(panel).getByRole("list", { name: "Drawings" });
    fireEvent.contextMenu(within(list).getByRole("button", { name: /Alpha/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));

    const dialog = await screen.findByRole("dialog", { name: "Rename drawing" });
    const input = within(dialog).getByLabelText("Title");
    expect(input).toHaveValue("Alpha");
    await user.clear(input);
    await user.type(input, "Architecture");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    await waitFor(() => {
      expect(docsMock.renameDrawing).toHaveBeenCalledWith(
        "drawings/alpha.excalidraw",
        "drawings/architecture.excalidraw",
      );
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Architecture" }),
    ).toBeInTheDocument();
    expect(
      within(list).getByRole("button", { name: /Architecture/ }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("fake-drawing-editor")).toBe(editorElement);
    expect(editorElement).toHaveAttribute("data-title", "Architecture");
  });

  it("renames a drawing with F2", async () => {
    const user = userEvent.setup();
    const renamed: FileDocument = {
      ...alpha,
      path: "drawings/alpha-v2.excalidraw",
      title: "Alpha v2",
      mtime: 16,
    };
    docsMock.renameDrawing.mockResolvedValueOnce(renamed);

    renderWorkspace();
    await openDrawing(user, "Alpha");

    const list = within(listPanel()).getByRole("list", { name: "Drawings" });
    const alphaButton = within(list).getByRole("button", { name: /Alpha/ });
    alphaButton.focus();
    fireEvent.keyDown(alphaButton, { key: "F2" });

    const dialog = await screen.findByRole("dialog", { name: "Rename drawing" });
    const input = within(dialog).getByLabelText("Title");
    await user.clear(input);
    await user.type(input, "Alpha v2");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    await waitFor(() => {
      expect(docsMock.renameDrawing).toHaveBeenCalledWith(
        "drawings/alpha.excalidraw",
        "drawings/alpha-v2.excalidraw",
      );
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Alpha v2" }),
    ).toBeInTheDocument();
  });

  it("deletes a non-active drawing from the list panel", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    const panel = await showDrawingList(user);
    const list = within(panel).getByRole("list", { name: "Drawings" });
    const betaButton = within(list).getByRole("button", { name: /Beta/ });
    betaButton.focus();
    fireEvent.keyDown(betaButton, { key: "Delete" });

    const dialog = await screen.findByRole("dialog", { name: "Delete drawing?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete drawing" }));

    await waitFor(() => {
      expect(docsMock.deleteDrawing).toHaveBeenCalledWith("drawings/beta.excalidraw");
    });
  });
});

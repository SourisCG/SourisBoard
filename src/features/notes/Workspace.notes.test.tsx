import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DocumentsModule from "@/shared/documents/documents";
import type { FileSummary } from "@/shared/documents/documents";
import type * as NotesModule from "@/features/notes/notes";
import type * as TauriModule from "@/shared/lib/tauri";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import { Workspace } from "@/features/notes/Workspace";
import { parseDrawingReferences } from "@/features/notes/drawingReferences";
import type * as DrawingReferencesModule from "@/features/notes/drawingReferences";

interface CrepeOptions {
  root: HTMLElement;
  defaultValue: string;
  features: Record<string, boolean>;
  featureConfigs: Record<string, { text?: string }>;
}

interface MarkdownListener {
  markdownUpdated(
    callback: (ctx: unknown, markdown: string, previous: string) => void,
  ): void;
}

interface ListenerRegistration {
  (listener: MarkdownListener): void;
}

type User = ReturnType<typeof userEvent.setup>;

interface NoteAnalysisResult {
  outline: Array<{ level: number; text: string }>;
  wordCount: number;
  drawingReferences: string[];
}

const notesMocks = vi.hoisted(() => ({
  listNotes: vi.fn<() => Promise<NotesModule.NoteSummary[]>>(),
  createNote: vi.fn<
    (folder: string | null, title: string) => Promise<NotesModule.NoteFile>
  >(),
  readNote: vi.fn<(path: string) => Promise<NotesModule.NoteFile>>(),
  saveNote: vi.fn<
    (
      path: string,
      content: string,
      expectedHash: string | null,
    ) => Promise<NotesModule.SaveResult>
  >(),
  deleteNote: vi.fn<(path: string) => Promise<void>>(),
  searchNotes: vi.fn<
    (query: string, limit: number) => Promise<NotesModule.SearchHit[]>
  >(),
  renameNote: vi.fn<
    (oldPath: string, newPath: string) => Promise<NotesModule.NoteFile>
  >(),
  getBacklinks: vi.fn<(path: string) => Promise<NotesModule.Backlink[]>>(),
  getTags: vi.fn<() => Promise<NotesModule.TagCount[]>>(),
  listFolders: vi.fn<() => Promise<string[]>>(),
  analyzeNote: vi.fn<(markdown: string) => Promise<NoteAnalysisResult>>(),
}));

const drawingReferencesMocks = vi.hoisted(() => ({
  parseDrawingReferencesAsync: vi.fn<(markdown: string) => Promise<string[]>>(),
  appendDrawingReferenceAsync: vi.fn<
    (markdown: string, path: string) => Promise<string>
  >(),
}));

const drawingsMocks = vi.hoisted(() => ({
  listDrawings: vi.fn<() => Promise<FileSummary[]>>(),
}));

const tauriState = vi.hoisted(() => ({ isTauri: true }));

const crepeMock = vi.hoisted(() => {
  class FakeCrepe {
    static instances: FakeCrepe[] = [];

    readonly options: CrepeOptions;
    destroyed = false;
    private markdownUpdated?: (
      ctx: unknown,
      markdown: string,
      previous: string,
    ) => void;

    constructor(options: CrepeOptions) {
      this.options = options;
      FakeCrepe.instances.push(this);
    }

    on(register: ListenerRegistration): void {
      register({
        markdownUpdated: (callback) => {
          this.markdownUpdated = callback;
        },
      });
    }

    async create(): Promise<void> {}

    async destroy(): Promise<void> {
      this.destroyed = true;
    }

    emitMarkdown(markdown: string, previous = ""): void {
      this.markdownUpdated?.(null, markdown, previous);
    }
  }

  return {
    FakeCrepe,
    CrepeFeature: {
      AI: "ai",
      TopBar: "topBar",
      Cursor: "cursor",
      Placeholder: "placeholder",
    },
  };
});

vi.mock("@/features/notes/notes", async (importOriginal) => {
  const actual = await importOriginal<typeof NotesModule>();

  return {
    ...actual,
    notesApi: notesMocks,
  };
});

vi.mock("@/shared/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof TauriModule>();

  return {
    ...actual,
    get isTauri() {
      return tauriState.isTauri;
    },
  };
});

vi.mock("@/shared/documents/documents", async (importOriginal) => {
  const actual = await importOriginal<typeof DocumentsModule>();

  return {
    ...actual,
    drawingsApi: {
      ...actual.drawingsApi,
      listDrawings: drawingsMocks.listDrawings,
    },
  };
});

vi.mock("@/features/notes/drawingReferences", async (importOriginal) => {
  const actual = await importOriginal<typeof DrawingReferencesModule>();

  return {
    ...actual,
    parseDrawingReferencesAsync: drawingReferencesMocks.parseDrawingReferencesAsync,
    appendDrawingReferenceAsync: drawingReferencesMocks.appendDrawingReferenceAsync,
  };
});

vi.mock("@milkdown/crepe", () => ({
  Crepe: crepeMock.FakeCrepe,
  CrepeFeature: crepeMock.CrepeFeature,
}));

const vault: VaultSummary = {
  id: "vault-1",
  name: "Product notes",
  path: "/home/souris/Vaults/Product",
  lastOpenedAt: "2026-01-15T10:00:00.000Z",
};

const alpha = {
  path: "notes/alpha.md",
  title: "Alpha",
  content: "# Alpha\n",
  hash: "hash-alpha",
  mtime: 1,
};

const beta = {
  path: "notes/beta.md",
  title: "Beta",
  content: "# Beta\n",
  hash: "hash-beta",
  mtime: 2,
};

const createdNote = {
  path: "notes/ideas/new-idea.md",
  title: "New idea",
  content: "# New idea\n",
  hash: "hash-new",
  mtime: 9,
};

const sketch: FileSummary = {
  path: "drawings/sketch.excalidraw",
  title: "Sketch",
  mtime: 4,
};

function renderWorkspace() {
  return render(<Workspace vault={vault} />);
}

async function waitForCrepe(minimum = 1): Promise<InstanceType<typeof crepeMock.FakeCrepe>> {
  await waitFor(() => {
    expect(crepeMock.FakeCrepe.instances.length).toBeGreaterThanOrEqual(minimum);
  });
  const instance = crepeMock.FakeCrepe.instances.at(-1);
  if (!instance) {
    throw new Error("Crepe instance was not created");
  }
  return instance;
}

function notesPanelName(): string {
  return i18n.t("notes.title");
}

async function showNoteList(user: User): Promise<HTMLElement> {
  if (!screen.queryByRole("complementary", { name: notesPanelName() })) {
    await user.click(
      screen.getByRole("button", { name: i18n.t("notes.showList") }),
    );
  }
  return screen.findByRole("complementary", { name: notesPanelName() });
}

function pageTitleInput(): HTMLElement {
  const candidate = screen
    .getAllByRole("textbox")
    .find((element) =>
      element instanceof HTMLInputElement
        ? element.type !== "search" && element.type !== "checkbox"
        : true,
    );
  if (!candidate) {
    throw new Error("The note page title input was not rendered");
  }
  return candidate;
}

async function openNote(user: User, title: string) {
  const panel = await showNoteList(user);
  const list = await within(panel).findByRole("list", { name: "Notes" });
  const before = crepeMock.FakeCrepe.instances.length;
  await user.click(
    within(list).getByRole("button", { name: `Open note “${title}”` }),
  );
  await waitFor(() => {
    expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
  });
  const instance = await waitForCrepe(before + 1);
  return instance;
}

beforeEach(async () => {
  tauriState.isTauri = true;
  crepeMock.FakeCrepe.instances.length = 0;
  notesMocks.listNotes.mockReset();
  notesMocks.createNote.mockReset();
  notesMocks.readNote.mockReset();
  notesMocks.saveNote.mockReset();
  notesMocks.deleteNote.mockReset();
  notesMocks.searchNotes.mockReset();
  notesMocks.renameNote.mockReset();
  notesMocks.getBacklinks.mockReset();
  notesMocks.getTags.mockReset();
  notesMocks.listFolders.mockReset();
  notesMocks.analyzeNote.mockReset();
  drawingReferencesMocks.parseDrawingReferencesAsync.mockReset();
  drawingReferencesMocks.appendDrawingReferenceAsync.mockReset();
  drawingsMocks.listDrawings.mockReset();

  notesMocks.listNotes.mockResolvedValue([
    { path: alpha.path, title: alpha.title, mtime: alpha.mtime },
    { path: beta.path, title: beta.title, mtime: beta.mtime },
  ]);
  notesMocks.createNote.mockResolvedValue(createdNote);
  notesMocks.renameNote.mockImplementation(async (_oldPath, newPath) => ({
    path: newPath,
    title: (newPath.split("/").at(-1) ?? newPath).replace(/\.md$/i, ""),
    content: alpha.content,
    hash: alpha.hash,
    mtime: 4,
  }));
  notesMocks.readNote.mockImplementation(async (path) =>
    path === beta.path ? beta : alpha,
  );
  notesMocks.saveNote.mockImplementation(async (_path, content) => ({
    hash: `hash-${content.length}`,
    mtime: 3,
  }));
  notesMocks.deleteNote.mockResolvedValue(undefined);
  notesMocks.searchNotes.mockResolvedValue([
    {
      path: beta.path,
      title: beta.title,
      snippet: "Find <mark>beta</mark> mentions",
    },
  ]);
  notesMocks.getBacklinks.mockResolvedValue([]);
  notesMocks.getTags.mockResolvedValue([{ tag: "#project", count: 3 }]);
  notesMocks.listFolders.mockResolvedValue(["notes", "notes/ideas"]);
  notesMocks.analyzeNote.mockResolvedValue({
    outline: [{ level: 1, text: "Alpha" }],
    wordCount: 2,
    drawingReferences: [],
  });
  drawingReferencesMocks.parseDrawingReferencesAsync.mockImplementation(
    async (markdown) => parseDrawingReferences(markdown),
  );
  drawingReferencesMocks.appendDrawingReferenceAsync.mockImplementation(
    async (markdown, path) =>
      `${markdown.trimEnd()}\n\n\`\`\`excalidraw\n${path}\n\`\`\`\n`,
  );
  drawingsMocks.listDrawings.mockResolvedValue([sketch]);

  await i18n.changeLanguage("en");
});

afterEach(() => {
  cleanup();
});

describe("Workspace notes orchestration", () => {
  it("loads the note list and opens the selected note in the editor", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    const panel = await showNoteList(user);
    const list = await within(panel).findByRole("list", { name: "Notes" });
    expect(within(list).getByRole("button", { name: "Open note “Alpha”" })).toBeInTheDocument();
    expect(notesMocks.listNotes).toHaveBeenCalledTimes(1);
    expect(notesMocks.getTags).toHaveBeenCalledTimes(1);

    const editor = await openNote(user, "Alpha");

    expect(notesMocks.readNote).toHaveBeenCalledWith(alpha.path);
    expect(editor.options.defaultValue).toBe(alpha.content);
    expect(screen.getByRole("group", { name: "Note editor" })).toBeInTheDocument();
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("keeps the note list collapsed on desktop and opens it from the header toggle", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await waitFor(() => {
      expect(notesMocks.listNotes).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByRole("complementary", { name: "Notes" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Notes" }),
    ).not.toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show note list" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await user.click(toggle);

    const panel = await screen.findByRole("complementary", { name: "Notes" });
    expect(
      within(panel).getByRole("list", { name: "Notes" }),
    ).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("renders an editable page title above the editor and renames the note on Enter", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await openNote(user, "Alpha");

    const titleInput = pageTitleInput();
    expect(titleInput).toHaveValue("Alpha");
    const editorGroup = screen.getByRole("group", { name: "Note editor" });
    expect(
      titleInput.compareDocumentPosition(editorGroup) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.clear(titleInput);
    await user.type(titleInput, "Renamed{Enter}");

    await waitFor(() => {
      expect(notesMocks.renameNote).toHaveBeenCalledWith(
        alpha.path,
        expect.stringMatching(/renamed\.md$/i),
      );
    });
  });

  it("commits the page title rename on blur", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await openNote(user, "Alpha");

    const titleInput = pageTitleInput();
    await user.clear(titleInput);
    await user.type(titleInput, "Renamed by blur");
    fireEvent.blur(titleInput);

    await waitFor(() => {
      expect(notesMocks.renameNote).toHaveBeenCalledWith(
        alpha.path,
        expect.stringMatching(/renamed[^/]*\.md$/i),
      );
    });
  });

  it("renders backlinks and tags for the active note and can hide the panel", async () => {
    const user = userEvent.setup();
    notesMocks.getBacklinks.mockResolvedValue([
      {
        path: beta.path,
        title: beta.title,
        snippet: "Links to <mark>Alpha</mark>",
      },
    ]);
    renderWorkspace();

    await openNote(user, "Alpha");

    await user.click(screen.getByRole("button", { name: "Toggle backlinks" }));
    const details = await screen.findByRole("complementary", {
      name: "Details",
    });
    const backlinksRegion = within(details).getByRole("region", {
      name: "Backlinks",
    });
    const backlink = await within(backlinksRegion).findByRole("button", {
      name: /Beta/,
    });
    expect(backlink.querySelector("mark")).toHaveTextContent("Alpha");

    const tagsRegion = within(details).getByRole("region", { name: "Tags" });
    expect(within(tagsRegion).getByText("#project")).toBeInTheDocument();
    expect(within(tagsRegion).getByTitle("3 notes use this tag")).toHaveTextContent(
      "3",
    );

    await user.click(screen.getByRole("button", { name: "Close details" }));
    expect(
      screen.queryByRole("complementary", { name: "Details" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Toggle backlinks" }));
    expect(
      screen.getByRole("complementary", { name: "Details" }),
    ).toBeInTheDocument();
  });

  it("opens a note from the backlinks panel", async () => {
    const user = userEvent.setup();
    notesMocks.getBacklinks.mockResolvedValue([
      { path: beta.path, title: beta.title, snippet: "" },
    ]);
    renderWorkspace();

    await openNote(user, "Alpha");
    await user.click(screen.getByRole("button", { name: "Toggle backlinks" }));
    const details = await screen.findByRole("complementary", {
      name: "Details",
    });
    const backlinksRegion = within(details).getByRole("region", {
      name: "Backlinks",
    });
    await user.click(
      await within(backlinksRegion).findByRole("button", { name: /Beta/ }),
    );

    expect(
      await screen.findByRole("heading", { level: 2, name: "Beta" }),
    ).toBeInTheDocument();
    expect(notesMocks.readNote).toHaveBeenCalledWith(beta.path);
  });

  it("flushes a pending save before opening the create dialog", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    const editor = await openNote(user, "Alpha");
    act(() => {
      editor.emitMarkdown("# Draft before create");
    });

    await user.click(screen.getByRole("button", { name: "New note" }));

    await waitFor(() => {
      expect(notesMocks.saveNote).toHaveBeenCalledWith(
        alpha.path,
        "# Draft before create",
        alpha.hash,
      );
    });
    expect(
      await screen.findByRole("dialog", { name: "Create note" }),
    ).toBeInTheDocument();
  });

  it("shows a loading error for the note list and retries", async () => {
    const user = userEvent.setup();
    notesMocks.listNotes.mockRejectedValueOnce("io_error");
    renderWorkspace();

    await showNoteList(user);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The note could not be read or written.");

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    const list = await screen.findByRole("list", { name: "Notes" });
    expect(within(list).getByRole("button", { name: "Open note “Alpha”" })).toBeInTheDocument();
    expect(notesMocks.listNotes).toHaveBeenCalledTimes(2);
  });

  it("shows a note load error and retries reading the selected note", async () => {
    const user = userEvent.setup();
    notesMocks.readNote.mockRejectedValueOnce("path_not_found");
    renderWorkspace();

    const panel = await showNoteList(user);
    const list = await within(panel).findByRole("list", { name: "Notes" });
    await user.click(within(list).getByRole("button", { name: "Open note “Alpha”" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not open note");
    expect(alert).toHaveTextContent("The selected path does not exist.");

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("heading", { level: 2, name: "Alpha" }),
    ).toBeInTheDocument();
    expect(notesMocks.readNote).toHaveBeenCalledTimes(2);
  });

  it("autosaves an edit after the debounce using the note hash", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    const editor = await openNote(user, "Alpha");

    act(() => {
      editor.emitMarkdown("# Alpha edited");
    });

    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(notesMocks.saveNote).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(notesMocks.saveNote).toHaveBeenCalledWith(
          alpha.path,
          "# Alpha edited",
          alpha.hash,
        );
      },
      { timeout: 2500 },
    );
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("renders the saving status while a save is in flight", async () => {
    const user = userEvent.setup();
    let resolveSave: ((value: NotesModule.SaveResult) => void) | undefined;
    notesMocks.saveNote.mockImplementationOnce(
      () =>
        new Promise<NotesModule.SaveResult>((resolve) => {
          resolveSave = resolve;
        }),
    );
    renderWorkspace();

    const editor = await openNote(user, "Alpha");
    act(() => {
      editor.emitMarkdown("# Slow save");
    });

    expect(
      await screen.findByText("Saving…", {}, { timeout: 2500 }),
    ).toBeInTheDocument();

    act(() => {
      resolveSave?.({ hash: "hash-slow", mtime: 5 });
    });

    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("shows a generic save error without conflict actions", async () => {
    const user = userEvent.setup();
    notesMocks.saveNote.mockRejectedValueOnce("io_error");
    renderWorkspace();

    const editor = await openNote(user, "Alpha");
    act(() => {
      editor.emitMarkdown("# Failing save");
    });

    expect(
      await screen.findByText("Save failed", {}, { timeout: 2500 }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("The note could not be read or written."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reload" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Overwrite" }),
    ).not.toBeInTheDocument();
  });

  it("shows conflict actions and reloads the note from disk", async () => {
    const user = userEvent.setup();
    notesMocks.saveNote.mockRejectedValueOnce("content_conflict");
    renderWorkspace();

    const editor = await openNote(user, "Alpha");
    act(() => {
      editor.emitMarkdown("# My local edit");
    });

    expect(
      await screen.findByText("Content conflict", {}, { timeout: 2500 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Overwrite" })).toBeInTheDocument();

    notesMocks.readNote.mockResolvedValueOnce({
      ...alpha,
      content: "# Disk version",
      hash: "hash-disk",
    });
    await user.click(screen.getByRole("button", { name: "Reload" }));

    await waitFor(() => {
      expect(notesMocks.readNote).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.queryByText("Content conflict")).not.toBeInTheDocument();
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("overwrites a conflicting save with a forced null expectedHash", async () => {
    const user = userEvent.setup();
    notesMocks.saveNote
      .mockRejectedValueOnce("content_conflict")
      .mockResolvedValueOnce({ hash: "hash-forced", mtime: 4 });
    renderWorkspace();

    const editor = await openNote(user, "Alpha");
    act(() => {
      editor.emitMarkdown("# Keep my version");
    });

    await screen.findByText("Content conflict", {}, { timeout: 2500 });
    await user.click(screen.getByRole("button", { name: "Overwrite" }));

    await waitFor(() => {
      expect(notesMocks.saveNote).toHaveBeenLastCalledWith(
        alpha.path,
        "# Keep my version",
        null,
      );
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("flushes a pending save before switching to another note", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    const editor = await openNote(user, "Alpha");
    act(() => {
      editor.emitMarkdown("# Alpha draft");
    });

    const panel = await showNoteList(user);
    const list = await within(panel).getByRole("list", { name: "Notes" });
    await user.click(within(list).getByRole("button", { name: "Open note “Beta”" }));

    await waitFor(() => {
      expect(notesMocks.saveNote).toHaveBeenCalledWith(
        alpha.path,
        "# Alpha draft",
        alpha.hash,
      );
    });
    await screen.findByRole("heading", { level: 2, name: "Beta" });
    expect(notesMocks.readNote).toHaveBeenCalledWith(beta.path);

    const saveOrder = notesMocks.saveNote.mock.invocationCallOrder[0];
    const betaReadIndex = notesMocks.readNote.mock.calls.findIndex(
      ([path]) => path === beta.path,
    );
    expect(saveOrder).toBeLessThan(
      notesMocks.readNote.mock.invocationCallOrder[betaReadIndex] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it("keeps the current note selected when a pending save conflicts", async () => {
    const user = userEvent.setup();
    notesMocks.saveNote.mockRejectedValueOnce("content_conflict");
    renderWorkspace();

    const editor = await openNote(user, "Alpha");
    act(() => {
      editor.emitMarkdown("# Unsaved Alpha");
    });

    const panel = await showNoteList(user);
    const list = await within(panel).getByRole("list", { name: "Notes" });
    await user.click(within(list).getByRole("button", { name: "Open note “Beta”" }));

    await screen.findByText("Content conflict", {}, { timeout: 2500 });
    expect(
      screen.getByRole("heading", { level: 2, name: "Alpha" }),
    ).toBeInTheDocument();
    expect(notesMocks.readNote).not.toHaveBeenCalledWith(beta.path);
    expect(within(list).getByRole("button", { name: "Open note “Alpha”" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("creates a note from the dialog and opens it", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await showNoteList(user);
    await user.click(screen.getByRole("button", { name: "New note" }));

    const dialog = await screen.findByRole("dialog", { name: "Create note" });
    await user.click(within(dialog).getByRole("button", { name: "Create note" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Enter a title for the note.",
    );

    await user.type(within(dialog).getByLabelText("Title"), "New idea");
    await user.type(
      within(dialog).getByLabelText("Folder (optional)"),
      "ideas",
    );
    await user.click(within(dialog).getByRole("button", { name: "Create note" }));

    await waitFor(() => {
      expect(notesMocks.createNote).toHaveBeenCalledWith("ideas", "New idea");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await screen.findByRole("heading", { level: 2, name: "New idea" });
    const panel = await showNoteList(user);
    const list = await within(panel).getByRole("list", { name: "Notes" });
    expect(
      within(list).getByRole("button", { name: "Open note “New idea”" }),
    ).toBeInTheDocument();
    const editor = await waitForCrepe();
    expect(editor.options.defaultValue).toBe(createdNote.content);
  });

  it("deletes the active note after confirmation", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await openNote(user, "Alpha");
    await user.click(screen.getByRole("button", { name: "Delete note" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Move note to trash?",
    });
    expect(dialog).toHaveAccessibleDescription(
      "“Alpha” will be moved to the trash.",
    );

    await user.click(within(dialog).getByRole("button", { name: "Move to trash" }));

    await waitFor(() => {
      expect(notesMocks.deleteNote).toHaveBeenCalledWith(alpha.path);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: "Open note “Alpha”" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Select a note" }),
    ).toBeInTheDocument();
  });

  it("debounces search, shows highlighted results and opens a result", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await showNoteList(user);
    const search = screen.getByRole("searchbox", { name: "Search notes" });

    fireEvent.change(search, { target: { value: "be" } });
    fireEvent.change(search, { target: { value: "beta" } });
    expect(notesMocks.searchNotes).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(notesMocks.searchNotes).toHaveBeenCalledWith("beta", 20);
      },
      { timeout: 1500 },
    );
    expect(notesMocks.searchNotes).toHaveBeenCalledTimes(1);

    const results = await screen.findByRole("list", { name: "Search results" });
    const result = within(results).getByRole("button", { name: "Open note “Beta”" });
    expect(result.querySelector("mark")).toHaveTextContent("beta");

    await user.click(result);

    await waitFor(() => {
      expect(notesMocks.readNote).toHaveBeenCalledWith(beta.path);
    });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Beta" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["Control", "{Control>}s{/Control}"],
    ["Meta", "{Meta>}s{/Meta}"],
  ])("saves immediately with %s+S", async (_label, shortcut) => {
    const user = userEvent.setup();
    renderWorkspace();

    const editor = await openNote(user, "Alpha");
    act(() => {
      editor.emitMarkdown("# Manual save");
    });

    await user.keyboard(shortcut);

    await waitFor(() => {
      expect(notesMocks.saveNote).toHaveBeenCalledWith(
        alpha.path,
        "# Manual save",
        alpha.hash,
      );
    });
  });

  it.each([
    ["Control", "{Control>}n{/Control}"],
    ["Meta", "{Meta>}n{/Meta}"],
  ])("opens the create dialog with %s+N", async (_label, shortcut) => {
    const user = userEvent.setup();
    renderWorkspace();

    await showNoteList(user);
    await user.keyboard(shortcut);

    expect(
      await screen.findByRole("dialog", { name: "Create note" }),
    ).toBeInTheDocument();
  });

  it("focuses the search field with Ctrl+P", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await showNoteList(user);
    const search = screen.getByRole("searchbox", { name: "Search notes" });
    await user.keyboard("{Control>}p{/Control}");

    expect(search).toHaveFocus();
  });

  it("renders the notes workspace in Spanish", async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage("es");
    renderWorkspace();

    const panel = await showNoteList(user);
    const list = await within(panel).findByRole("list", { name: "Notas" });
    expect(screen.getByText("2 notas")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nueva nota" })).toBeInTheDocument();
    expect(
      screen.getByRole("searchbox", { name: "Buscar notas" }),
    ).toBeInTheDocument();

    await user.click(
      within(list).getByRole("button", { name: "Abrir la nota «Alpha»" }),
    );

    expect(
      await screen.findByRole("heading", { level: 2, name: "Alpha" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Editor de nota" })).toBeInTheDocument();
    expect(await screen.findByText("Guardado")).toBeInTheDocument();
  });

  it("loads folders and analyzes notes through the Rust bridge in Tauri", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await showNoteList(user);
    await waitFor(() => {
      expect(notesMocks.listFolders).toHaveBeenCalledTimes(1);
    });

    await openNote(user, "Alpha");

    await waitFor(() => {
      expect(notesMocks.analyzeNote).toHaveBeenCalledWith(alpha.content);
    });
    await waitFor(() => {
      expect(
        drawingReferencesMocks.parseDrawingReferencesAsync,
      ).toHaveBeenCalledWith(alpha.content);
    });
  });

  it("appends drawing references through the Rust bridge in Tauri", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await openNote(user, "Alpha");
    await user.click(screen.getByRole("button", { name: "Insert drawing" }));

    const dialog = await screen.findByRole("dialog", { name: "Insert drawing" });
    const drawingsList = await within(dialog).findByRole("list", {
      name: "Drawings",
    });
    await user.click(
      await within(drawingsList).findByRole("button", { name: /Sketch/ }),
    );

    await waitFor(() => {
      expect(
        drawingReferencesMocks.appendDrawingReferenceAsync,
      ).toHaveBeenCalledWith(alpha.content, sketch.path);
    });
  });

  it("does not call the notes bridge outside Tauri", async () => {
    tauriState.isTauri = false;
    renderWorkspace();

    expect(screen.getByRole("status")).toHaveTextContent(
      "This feature is only available in the desktop app.",
    );
    expect(notesMocks.listNotes).not.toHaveBeenCalled();
    expect(notesMocks.getTags).not.toHaveBeenCalled();
    expect(notesMocks.readNote).not.toHaveBeenCalled();
    expect(notesMocks.saveNote).not.toHaveBeenCalled();
  });
});

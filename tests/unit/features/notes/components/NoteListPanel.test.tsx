import { createRef, type ComponentType } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteSummary, SearchHit } from "@/features/notes/api/notes";
import i18n from "@/i18n";
import { NoteListPanel, type NoteListPanelProps } from "@/features/notes/components/NoteListPanel";

const notes: NoteSummary[] = [
  { path: "notes/alpha.md", title: "Alpha", mtime: 1 },
  { path: "notes/beta.md", title: "Beta", mtime: 2 },
];

const nestedNotes: NoteSummary[] = [
  { path: "notes/work/plan.md", title: "Plan", mtime: 100 },
  { path: "notes/work/roadmap.md", title: "Roadmap", mtime: 300 },
  { path: "notes/personal/diary.md", title: "Diary", mtime: 200 },
];

const hits: SearchHit[] = [
  {
    path: "notes/alpha.md",
    title: "Alpha",
    snippet: "Read <mark>alpha</mark> notes",
  },
];

type NoteSortMode = "recent" | "alpha";

// Phase 3 contract: the panel grows folder-tree, sort, favorite, and file
// action wiring without changing the existing note-list contract.
type Phase3NoteListPanelProps = NoteListPanelProps & {
  sortMode?: NoteSortMode;
  onSortChange?: (mode: NoteSortMode) => void;
  favoritePaths?: string[];
  onToggleFavorite?: (path: string, favorite: boolean) => void;
  onCreateFolder?: (folder: string | null) => void;
  onRenameNote?: (oldPath: string, newPath: string) => void;
  onMoveNote?: (path: string, destinationFolder: string) => void;
  folders?: string[];
  onNewNoteInFolder?: (folder: string) => void;
  onCreateNoteInFolder?: (folder: string) => void;
  onRenameFolder?: (oldFolder: string, newFolder: string) => void;
  onDeleteFolder?: (folder: string) => void;
};

const Phase3NoteListPanel = NoteListPanel as unknown as ComponentType<Phase3NoteListPanelProps>;

function renderPanel(overrides: Partial<Phase3NoteListPanelProps> = {}) {
  const props: Phase3NoteListPanelProps = {
    notes,
    loading: false,
    errorKey: null,
    selectedPath: null,
    query: "",
    onQueryChange: vi.fn(),
    searchResults: null,
    searchLoading: false,
    searchErrorKey: null,
    onSelectNote: vi.fn(),
    onNewNote: vi.fn(),
    onRetry: vi.fn(),
    onClearSearch: vi.fn(),
    searchInputRef: createRef<HTMLInputElement>(),
    open: false,
    sortMode: "recent",
    onSortChange: vi.fn(),
    favoritePaths: [],
    onToggleFavorite: vi.fn(),
    onCreateFolder: vi.fn(),
    onRenameNote: vi.fn(),
    onMoveNote: vi.fn(),
    folders: [],
    onNewNoteInFolder: vi.fn(),
    onCreateNoteInFolder: vi.fn(),
    onRenameFolder: vi.fn(),
    onDeleteFolder: vi.fn(),
    ...overrides,
  };

  const view = render(<Phase3NoteListPanel {...props} />);
  return {
    ...view,
    props,
    rerenderWith: (next: Partial<Phase3NoteListPanelProps>) =>
      view.rerender(<Phase3NoteListPanel {...props} {...next} />),
  };
}

function noteLabels(): string[] {
  return screen
    .getAllByRole("button", { name: /^Open note “/ })
    .map((button) => button.getAttribute("aria-label") ?? "");
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

describe("NoteListPanel", () => {
  it("shows a loading status while notes are loading", () => {
    renderPanel({ loading: true, notes: [] });

    expect(screen.getByRole("status")).toHaveTextContent("Loading notes…");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("shows the empty state when there are no notes", () => {
    renderPanel({ notes: [] });

    expect(screen.getByText("No notes yet")).toBeInTheDocument();
    expect(
      screen.getByText("Create your first note to start writing."),
    ).toBeInTheDocument();
    expect(screen.getByText("0 notes")).toBeInTheDocument();
  });

  it("renders note summaries and marks the selected note", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({ selectedPath: "notes/alpha.md" });

    const list = screen.getByRole("list", { name: "Notes" });
    const alpha = within(list).getByRole("button", { name: /Alpha/ });
    expect(alpha).toHaveAttribute("aria-current", "page");
    expect(alpha).toHaveAttribute("title", "notes/alpha.md");
    expect(within(list).getByText("notes/beta.md")).toBeInTheDocument();
    expect(screen.getByText("2 notes")).toBeInTheDocument();

    await user.click(within(list).getByRole("button", { name: /Beta/ }));

    expect(props.onSelectNote).toHaveBeenCalledWith("notes/beta.md", "Beta");
  });

  it("forwards search input changes and clear actions", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({ query: "al" });

    const search = screen.getByRole("searchbox", { name: "Search notes" });
    fireEvent.change(search, { target: { value: "alpha" } });
    expect(props.onQueryChange).toHaveBeenCalledWith("alpha");

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(props.onClearSearch).toHaveBeenCalledTimes(1);

    await user.click(search);
    await user.keyboard("{Escape}");
    expect(props.onClearSearch).toHaveBeenCalledTimes(2);
  });

  it("renders search loading, results and snippets, and opens a result", async () => {
    const user = userEvent.setup();
    const { props, rerenderWith } = renderPanel({
      query: "alpha",
      searchLoading: true,
    });

    expect(screen.getByRole("status")).toHaveTextContent("Searching…");

    rerenderWith({ searchLoading: false, searchResults: hits });

    const results = screen.getByRole("list", { name: "Search results" });
    const resultButton = within(results).getByRole("button", { name: /Alpha/ });
    expect(within(resultButton).getByText("alpha")).toBeInTheDocument();
    expect(resultButton.querySelector("mark")).toHaveTextContent("alpha");

    await user.click(resultButton);

    expect(props.onSelectNote).toHaveBeenCalledWith("notes/alpha.md", "Alpha");
  });

  it("shows search empty and error states", () => {
    const { rerenderWith } = renderPanel({ query: "zz", searchResults: [] });

    expect(screen.getByText("No notes match “zz”.")).toBeInTheDocument();

    rerenderWith({ searchErrorKey: "permissionDenied", searchResults: null });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "You do not have permission to access that folder.",
    );
  });

  it("shows the list error state and retries", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({ errorKey: "ioError" });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The note could not be read or written.",
    );

    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it("fires the create-note callback from the header action", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.click(screen.getByRole("button", { name: "New note" }));

    expect(props.onNewNote).toHaveBeenCalledTimes(1);
  });

  it("renders nested note paths as collapsible folder nodes", async () => {
    const user = userEvent.setup();
    renderPanel({ notes: nestedNotes, sortMode: "recent" });

    const list = screen.getByRole("list", { name: "Notes" });
    const work = within(list).getByRole("button", { name: "work" });
    const personal = within(list).getByRole("button", { name: "personal" });

    expect(work).toHaveAttribute("aria-expanded", "true");
    expect(personal).toHaveAttribute("aria-expanded", "true");
    expect(
      within(list).getByRole("button", { name: "Open note “Plan”" }),
    ).toBeInTheDocument();
    expect(
      within(list).getByRole("button", { name: "Open note “Diary”" }),
    ).toBeInTheDocument();

    await user.click(work);

    expect(work).toHaveAttribute("aria-expanded", "false");
    expect(
      within(list).queryByRole("button", { name: "Open note “Plan”" }),
    ).not.toBeInTheDocument();
    expect(
      within(list).queryByRole("button", { name: "Open note “Roadmap”" }),
    ).not.toBeInTheDocument();
    expect(
      within(list).getByRole("button", { name: "Open note “Diary”" }),
    ).toBeInTheDocument();

    await user.click(work);

    expect(work).toHaveAttribute("aria-expanded", "true");
    expect(
      within(list).getByRole("button", { name: "Open note “Plan”" }),
    ).toBeInTheDocument();
  });

  it("drops notes onto the exact folder path shown in the tree", () => {
    const { props } = renderPanel({ notes: nestedNotes });

    const list = screen.getByRole("list", { name: "Notes" });
    const workButton = within(list).getByRole("button", { name: "work" });
    const folderRow = workButton.parentElement;

    expect(folderRow).not.toBeNull();
    fireEvent.drop(folderRow as HTMLElement, {
      dataTransfer: {
        getData: () => "notes/work/plan.md",
      },
    });

    expect(props.onMoveNote).toHaveBeenCalledWith(
      "notes/work/plan.md",
      "notes/work",
    );
  });

  it("sorts notes by recent activity or A-Z through the sort toggle", async () => {
    const user = userEvent.setup();
    const { props, rerenderWith } = renderPanel({ sortMode: "recent" });

    const sortGroup = screen.getByRole("group", { name: "Sort notes" });
    expect(within(sortGroup).getByRole("button", { name: "Recent" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(noteLabels()).toEqual(["Open note “Beta”", "Open note “Alpha”"]);

    await user.click(within(sortGroup).getByRole("button", { name: "A-Z" }));

    expect(props.onSortChange).toHaveBeenCalledWith("alpha");

    rerenderWith({ sortMode: "alpha" });

    expect(
      within(screen.getByRole("group", { name: "Sort notes" })).getByRole("button", {
        name: "A-Z",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(noteLabels()).toEqual(["Open note “Alpha”", "Open note “Beta”"]);
  });

  it("shows favorite stars and toggles each note favorite state", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({ favoritePaths: ["notes/alpha.md"] });

    const list = screen.getByRole("list", { name: "Notes" });
    const remove = within(list).getByRole("button", {
      name: "Remove “Alpha” from favorites",
    });
    const add = within(list).getByRole("button", {
      name: "Add “Beta” to favorites",
    });

    expect(remove).toHaveAttribute("aria-pressed", "true");
    expect(add).toHaveAttribute("aria-pressed", "false");

    await user.click(remove);
    await user.click(add);

    expect(props.onToggleFavorite).toHaveBeenNthCalledWith(
      1,
      "notes/alpha.md",
      false,
    );
    expect(props.onToggleFavorite).toHaveBeenNthCalledWith(
      2,
      "notes/beta.md",
      true,
    );
  });

  it("creates a folder from the header action", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.click(screen.getByRole("button", { name: "New folder" }));

    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    await user.type(within(dialog).getByLabelText("Folder name"), "projects");
    await user.click(within(dialog).getByRole("button", { name: "Create folder" }));

    await waitFor(() => {
      expect(props.onCreateFolder).toHaveBeenCalledWith("projects");
    });
  });

  it("renames a note from its actions menu", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    const list = screen.getByRole("list", { name: "Notes" });
    await user.click(
      within(list).getByRole("button", { name: "Note actions for “Alpha”" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename note" }));

    const dialog = await screen.findByRole("dialog", { name: "Rename note" });
    const path = within(dialog).getByLabelText("New path");
    await user.clear(path);
    await user.type(path, "notes/alpha-v2.md");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    await waitFor(() => {
      expect(props.onRenameNote).toHaveBeenCalledWith(
        "notes/alpha.md",
        "notes/alpha-v2.md",
      );
    });
  });

  it("moves a note to another folder from its actions menu", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    const list = screen.getByRole("list", { name: "Notes" });
    await user.click(
      within(list).getByRole("button", { name: "Note actions for “Alpha”" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Move note" }));

    const dialog = await screen.findByRole("dialog", { name: "Move note" });
    await user.type(
      within(dialog).getByLabelText("Folder"),
      "notes/archive",
    );
    await user.click(within(dialog).getByRole("button", { name: "Move" }));

    await waitFor(() => {
      expect(props.onMoveNote).toHaveBeenCalledWith(
        "notes/alpha.md",
        "notes/archive",
      );
    });
  });

  it("renders empty folders from the folders prop even when they contain no notes", () => {
    renderPanel({
      notes: [],
      folders: ["notes/empty-folder", "notes/work/sub"],
    });

    const list = screen.getByRole("list", { name: "Notes" });
    const emptyFolder = within(list).getByRole("button", {
      name: "empty-folder",
    });
    expect(emptyFolder).toHaveAttribute("aria-expanded", "true");
    expect(
      within(list).getByRole("button", { name: "work" }),
    ).toBeInTheDocument();
    expect(
      within(list).getByRole("button", { name: "sub" }),
    ).toBeInTheDocument();
  });

  it("opens a folder context menu on right-click", async () => {
    renderPanel({ notes: [], folders: ["notes/work"] });

    const list = screen.getByRole("list", { name: "Notes" });
    const folderButton = within(list).getByRole("button", { name: "work" });
    fireEvent.contextMenu(folderButton.parentElement ?? folderButton);

    expect(
      await screen.findByRole("menuitem", {
        name: /rename folder|renameFolder/i,
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("menuitem", {
        name: /delete folder|deleteFolder/i,
      }),
    ).toBeInTheDocument();
  });

  it("creates a note inside a folder from the folder context menu", async () => {
    const user = userEvent.setup();
    const onNewNoteInFolder = vi.fn();
    const onCreateNoteInFolder = vi.fn();
    renderPanel({
      notes: [],
      folders: ["notes/work"],
      onNewNoteInFolder,
      onCreateNoteInFolder,
    });

    const list = screen.getByRole("list", { name: "Notes" });
    const folderButton = within(list).getByRole("button", { name: "work" });
    fireEvent.contextMenu(folderButton.parentElement ?? folderButton);
    await user.click(
      await screen.findByRole("menuitem", {
        name: /new note in folder|newNoteInFolder/i,
      }),
    );

    await waitFor(() => {
      const calls = [
        ...onNewNoteInFolder.mock.calls,
        ...onCreateNoteInFolder.mock.calls,
      ];
      expect(calls).toHaveLength(1);
      expect(calls[0]?.[0]).toBe("notes/work");
    });
  });

  it("renames a folder from the folder context menu", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({ notes: [], folders: ["notes/work"] });

    const list = screen.getByRole("list", { name: "Notes" });
    const folderButton = within(list).getByRole("button", { name: "work" });
    fireEvent.contextMenu(folderButton.parentElement ?? folderButton);
    await user.click(
      await screen.findByRole("menuitem", {
        name: /rename folder|renameFolder/i,
      }),
    );

    const dialog = await screen.findByRole("dialog", {
      name: /rename folder|renameFolder/i,
    });
    const input = within(dialog).getByLabelText(
      /folder name|new name|new path/i,
    );
    await user.clear(input);
    await user.type(input, "notes/team");
    await user.click(
      within(dialog).getByRole("button", {
        name: /^rename$|rename folder/i,
      }),
    );

    await waitFor(() => {
      expect(props.onRenameFolder).toHaveBeenCalledWith(
        "notes/work",
        "notes/team",
      );
    });
  });

  it("deletes a folder from the folder context menu", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({ notes: [], folders: ["notes/work"] });

    const list = screen.getByRole("list", { name: "Notes" });
    const folderButton = within(list).getByRole("button", { name: "work" });
    fireEvent.contextMenu(folderButton.parentElement ?? folderButton);
    await user.click(
      await screen.findByRole("menuitem", {
        name: /delete folder|deleteFolder/i,
      }),
    );

    const confirm = screen.queryByRole("dialog", {
      name: /delete folder|deleteFolder/i,
    });
    if (confirm) {
      await user.click(
        within(confirm).getByRole("button", {
          name: /delete folder|deleteFolder|^delete$/i,
        }),
      );
    }

    await waitFor(() => {
      expect(props.onDeleteFolder).toHaveBeenCalledWith("notes/work");
    });
  });

  it("drops a note onto an empty folder path shown in the tree", () => {
    const { props } = renderPanel({
      notes: [],
      folders: ["notes/empty-folder"],
    });

    const list = screen.getByRole("list", { name: "Notes" });
    const folderButton = within(list).getByRole("button", {
      name: "empty-folder",
    });
    const folderRow = folderButton.parentElement;

    expect(folderRow).not.toBeNull();
    fireEvent.drop(folderRow as HTMLElement, {
      dataTransfer: {
        getData: () => "notes/alpha.md",
      },
    });

    expect(props.onMoveNote).toHaveBeenCalledWith(
      "notes/alpha.md",
      "notes/empty-folder",
    );
  });

  it("renames a note from its right-click context menu", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    const list = screen.getByRole("list", { name: "Notes" });
    const alphaButton = within(list).getByRole("button", {
      name: "Open note “Alpha”",
    });
    fireEvent.contextMenu(alphaButton);
    await user.click(await screen.findByRole("menuitem", { name: "Rename note" }));

    const dialog = await screen.findByRole("dialog", { name: "Rename note" });
    const input = within(dialog).getByLabelText("New path");
    await user.clear(input);
    await user.type(input, "notes/alpha-context.md");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    await waitFor(() => {
      expect(props.onRenameNote).toHaveBeenCalledWith(
        "notes/alpha.md",
        "notes/alpha-context.md",
      );
    });
  });

  it("renames a focused note row when pressing F2", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    const list = screen.getByRole("list", { name: "Notes" });
    const betaButton = within(list).getByRole("button", {
      name: "Open note “Beta”",
    });
    betaButton.focus();
    fireEvent.keyDown(betaButton, { key: "F2" });

    const dialog = await screen.findByRole("dialog", { name: "Rename note" });
    const input = within(dialog).getByLabelText("New path");
    expect(input).toHaveValue("notes/beta.md");
    await user.clear(input);
    await user.type(input, "notes/beta-f2.md");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    await waitFor(() => {
      expect(props.onRenameNote).toHaveBeenCalledWith(
        "notes/beta.md",
        "notes/beta-f2.md",
      );
    });
  });

  it("renames a focused folder row when pressing F2", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({ notes: [], folders: ["notes/work"] });

    const list = screen.getByRole("list", { name: "Notes" });
    const folderButton = within(list).getByRole("button", { name: "work" });
    folderButton.focus();
    fireEvent.keyDown(folderButton, { key: "F2" });

    const dialog = await screen.findByRole("dialog", {
      name: /rename folder|renameFolder/i,
    });
    const input = within(dialog).getByLabelText("Folder name");
    expect(input).toHaveValue("notes/work");
    await user.clear(input);
    await user.type(input, "notes/projects");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    await waitFor(() => {
      expect(props.onRenameFolder).toHaveBeenCalledWith(
        "notes/work",
        "notes/projects",
      );
    });
  });

  it("moves a nested note to root when dropped onto the panel body", () => {
    const { props } = renderPanel({ notes: nestedNotes });

    const list = screen.getByRole("list", { name: "Notes" });
    const body = list.parentElement as HTMLElement;
    fireEvent.drop(body, {
      dataTransfer: {
        getData: () => "notes/work/plan.md",
      },
    });

    expect(props.onMoveNote).toHaveBeenCalledWith("notes/work/plan.md", "notes");
  });

  it("exposes Move to root and Move to folder in the nested note context menu", async () => {
    renderPanel({
      notes: nestedNotes,
      folders: ["notes/work", "notes/personal"],
    });

    const list = screen.getByRole("list", { name: "Notes" });
    const planButton = within(list).getByRole("button", { name: "Open note “Plan”" });
    fireEvent.contextMenu(planButton);

    expect(
      await screen.findByRole("menuitem", { name: "Move to root" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("menuitem", { name: "Move to folder" }),
    ).toBeInTheDocument();
  });

  it("opens a root context menu when right-clicking empty panel body space", async () => {
    renderPanel({ notes: nestedNotes });

    const list = screen.getByRole("list", { name: "Notes" });
    const body = list.parentElement as HTMLElement;
    fireEvent.contextMenu(body);

    expect(
      await screen.findByRole("menuitem", { name: "New note in root" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("menuitem", { name: "New folder" }),
    ).toBeInTheDocument();
  });

  it("moves a note to root when MoveNoteDialog is submitted empty", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({ notes: nestedNotes });

    const list = screen.getByRole("list", { name: "Notes" });
    await user.click(
      within(list).getByRole("button", { name: "Note actions for “Plan”" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Move note" }));

    const dialog = await screen.findByRole("dialog", { name: "Move note" });
    await user.click(within(dialog).getByRole("button", { name: "Move" }));

    await waitFor(() => {
      expect(props.onMoveNote).toHaveBeenCalledWith("notes/work/plan.md", "notes");
    });
  });
});

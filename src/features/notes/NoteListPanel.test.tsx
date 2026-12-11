import { createRef, type ComponentType } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteSummary, SearchHit } from "@/features/notes/notes";
import i18n from "@/i18n";
import { NoteListPanel, type NoteListPanelProps } from "@/features/notes/NoteListPanel";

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
});

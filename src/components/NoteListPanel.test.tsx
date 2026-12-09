import { createRef } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteSummary, SearchHit } from "@/lib/notes";
import i18n from "@/i18n";
import { NoteListPanel, type NoteListPanelProps } from "./NoteListPanel";

const notes: NoteSummary[] = [
  { path: "notes/alpha.md", title: "Alpha", mtime: 1 },
  { path: "notes/beta.md", title: "Beta", mtime: 2 },
];

const hits: SearchHit[] = [
  {
    path: "notes/alpha.md",
    title: "Alpha",
    snippet: "Read <mark>alpha</mark> notes",
  },
];

function renderPanel(overrides: Partial<NoteListPanelProps> = {}) {
  const props: NoteListPanelProps = {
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
    ...overrides,
  };

  const view = render(<NoteListPanel {...props} />);
  return { ...view, props, rerenderWith: (next: Partial<NoteListPanelProps>) => view.rerender(<NoteListPanel {...props} {...next} />) };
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
});

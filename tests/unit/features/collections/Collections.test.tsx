import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as NotesModule from "@/features/notes/api/notes";
import type { NoteSummary, TagCount } from "@/features/notes/api/notes";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import { Collections } from "@/features/collections/Collections";

const notesMock = vi.hoisted(() => ({
  listFavorites: vi.fn<() => Promise<string[]>>(),
  toggleFavorite: vi.fn<(path: string) => Promise<boolean>>(),
  listNotes: vi.fn<() => Promise<NoteSummary[]>>(),
  getTags: vi.fn<() => Promise<TagCount[]>>(),
  listNotesByTag: vi.fn<(tag: string) => Promise<NoteSummary[]>>(),
}));

vi.mock("@/features/notes/api/notes", async (importOriginal) => {
  const actual = await importOriginal<typeof NotesModule>();

  return {
    ...actual,
    notesApi: {
      ...actual.notesApi,
      ...notesMock,
    },
  };
});

const vault: VaultSummary = {
  id: "vault-1",
  name: "Product notes",
  path: "/home/souris/Vaults/Product",
  lastOpenedAt: "2026-01-15T10:00:00.000Z",
};

const alpha: NoteSummary = {
  path: "notes/alpha.md",
  title: "Alpha",
  mtime: 1,
};

const beta: NoteSummary = {
  path: "notes/beta.md",
  title: "Beta",
  mtime: 2,
};

const tags: TagCount[] = [{ tag: "#project", count: 3 }];

function renderCollections(section: "favorites" | "tags") {
  const onOpenNote = vi.fn<(path: string, title: string) => void>();
  const view = render(
    <Collections vault={vault} section={section} onOpenNote={onOpenNote} />,
  );
  return { ...view, onOpenNote };
}

beforeEach(async () => {
  notesMock.listFavorites.mockReset();
  notesMock.toggleFavorite.mockReset();
  notesMock.listNotes.mockReset();
  notesMock.getTags.mockReset();
  notesMock.listNotesByTag.mockReset();

  notesMock.listFavorites.mockResolvedValue([alpha.path]);
  notesMock.toggleFavorite.mockResolvedValue(false);
  notesMock.listNotes.mockResolvedValue([alpha, beta]);
  notesMock.getTags.mockResolvedValue(tags);
  notesMock.listNotesByTag.mockResolvedValue([beta]);

  localStorage.clear();
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  localStorage.clear();
  await i18n.changeLanguage("en");
});

describe("Collections: Favorites", () => {
  it("lists favorites, opens a note, and can remove a favorite", async () => {
    const user = userEvent.setup();
    const { onOpenNote } = renderCollections("favorites");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Favorites" }),
    ).toBeInTheDocument();

    const list = await screen.findByRole("list", { name: "Favorite notes" });
    const open = within(list).getByRole("button", { name: "Open note “Alpha”" });
    await user.click(open);
    expect(onOpenNote).toHaveBeenCalledWith(alpha.path, alpha.title);

    await user.click(
      within(list).getByRole("button", {
        name: "Remove “Alpha” from favorites",
      }),
    );

    await waitFor(() => {
      expect(notesMock.toggleFavorite).toHaveBeenCalledWith(alpha.path);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Open note “Alpha”" }),
      ).not.toBeInTheDocument();
    });
  });

  it("shows the favorites empty state", async () => {
    notesMock.listFavorites.mockResolvedValueOnce([]);
    renderCollections("favorites");

    expect(
      await screen.findByRole("heading", { level: 2, name: "No favorites yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Notes you mark as favorites will appear here."),
    ).toBeInTheDocument();
    expect(notesMock.listFavorites).toHaveBeenCalledTimes(1);
  });

  it("shows a favorites error and retries", async () => {
    const user = userEvent.setup();
    notesMock.listFavorites.mockRejectedValueOnce("io_error");
    renderCollections("favorites");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The note could not be read or written.");

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("list", { name: "Favorite notes" }),
    ).toBeInTheDocument();
    expect(notesMock.listFavorites).toHaveBeenCalledTimes(2);
  });
});

describe("Collections: Tags", () => {
  it("lists tags with counts and loads matching notes for a tag", async () => {
    const user = userEvent.setup();
    const { onOpenNote } = renderCollections("tags");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Tags" }),
    ).toBeInTheDocument();

    const tagsList = await screen.findByRole("list", { name: "Tags" });
    const tag = within(tagsList).getByRole("button", {
      name: "#project, 3 notes",
    });

    await user.click(tag);

    await waitFor(() => {
      expect(notesMock.listNotesByTag).toHaveBeenCalledWith("#project");
    });

    const notesList = await screen.findByRole("list", {
      name: "Notes tagged “#project”",
    });
    await user.click(
      within(notesList).getByRole("button", { name: "Open note “Beta”" }),
    );

    expect(onOpenNote).toHaveBeenCalledWith(beta.path, beta.title);
  });

  it("shows the tags empty state", async () => {
    notesMock.getTags.mockResolvedValueOnce([]);
    renderCollections("tags");

    expect(
      await screen.findByRole("heading", { level: 2, name: "No tags yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Add tags to your notes to see them here."),
    ).toBeInTheDocument();
    expect(notesMock.getTags).toHaveBeenCalledTimes(1);
  });

  it("shows a tags error and retries", async () => {
    const user = userEvent.setup();
    notesMock.getTags.mockRejectedValueOnce("permission_denied");
    renderCollections("tags");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "You do not have permission to access that folder.",
    );

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("list", { name: "Tags" })).toBeInTheDocument();
    expect(notesMock.getTags).toHaveBeenCalledTimes(2);
  });
});

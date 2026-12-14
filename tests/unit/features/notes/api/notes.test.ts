import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as TauriModule from "@/shared/lib/tauri";

const invokeMock = vi.hoisted(() =>
  vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
);

vi.mock("@/shared/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof TauriModule>();

  return {
    ...actual,
    invoke: invokeMock,
  };
});

import {
  createNote,
  deleteNote,
  getBacklinks,
  getTags,
  listNotes,
  noteErrorKey,
  readNote,
  saveNote,
  searchNotes,
} from "@/features/notes/api/notes";

beforeEach(() => {
  invokeMock.mockReset();
});

describe("notes API wrappers", () => {
  it("forwards every command and its arguments to the Tauri invoke bridge", async () => {
    invokeMock.mockResolvedValue([]);

    await listNotes();
    await createNote("projects", "Idea");
    await createNote(null, "Root note");
    await readNote("notes/idea.md");
    await saveNote("notes/idea.md", "# Idea", "hash-1");
    await deleteNote("notes/idea.md");
    await searchNotes("idea", 20);
    await getBacklinks("notes/idea.md");
    await getTags();

    expect(invokeMock).toHaveBeenNthCalledWith(1, "list_notes");
    expect(invokeMock).toHaveBeenNthCalledWith(2, "create_note", {
      folder: "projects",
      title: "Idea",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, "create_note", {
      folder: null,
      title: "Root note",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(4, "read_note", {
      path: "notes/idea.md",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(5, "save_note", {
      path: "notes/idea.md",
      content: "# Idea",
      expectedHash: "hash-1",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(6, "delete_note", {
      path: "notes/idea.md",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(7, "search_notes", {
      query: "idea",
      limit: 20,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(8, "get_backlinks", {
      path: "notes/idea.md",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(9, "get_tags");
  });

  it("returns the payload from the invoke bridge unchanged", async () => {
    const note = {
      path: "notes/idea.md",
      title: "Idea",
      content: "# Idea",
      hash: "hash-1",
      mtime: 10,
    };
    const saveResult = { hash: "hash-2", mtime: 11 };
    const hit = {
      path: "notes/idea.md",
      title: "Idea",
      snippet: "<mark>Idea</mark>",
    };

    invokeMock
      .mockResolvedValueOnce([{ path: note.path, title: note.title, mtime: note.mtime }])
      .mockResolvedValueOnce(note)
      .mockResolvedValueOnce(saveResult)
      .mockResolvedValueOnce([hit])
      .mockResolvedValueOnce([hit])
      .mockResolvedValueOnce([{ tag: "#idea", count: 2 }]);

    await expect(listNotes()).resolves.toEqual([
      { path: note.path, title: note.title, mtime: note.mtime },
    ]);
    await expect(readNote(note.path)).resolves.toBe(note);
    await expect(saveNote(note.path, note.content, note.hash)).resolves.toBe(
      saveResult,
    );
    await expect(searchNotes("idea", 20)).resolves.toEqual([hit]);
    await expect(getBacklinks(note.path)).resolves.toEqual([hit]);
    await expect(getTags()).resolves.toEqual([{ tag: "#idea", count: 2 }]);
  });
});

describe("noteErrorKey", () => {
  it("maps backend error codes to translation keys", () => {
    expect(noteErrorKey("content_conflict")).toBe("contentConflict");
    expect(noteErrorKey("invalid_name")).toBe("invalidName");
    expect(noteErrorKey("io_error")).toBe("ioError");
    expect(noteErrorKey("path_not_found")).toBe("pathNotFound");
    expect(noteErrorKey("permission_denied")).toBe("permissionDenied");
    expect(noteErrorKey("not_tauri")).toBe("notTauri");
  });

  it("normalizes Error instances and falls back to a generic key", () => {
    expect(noteErrorKey(new Error("content_conflict"))).toBe("contentConflict");
    expect(noteErrorKey("unexpected_failure")).toBe("generic");
    expect(noteErrorKey(42)).toBe("generic");
    expect(noteErrorKey(null)).toBe("generic");
  });
});

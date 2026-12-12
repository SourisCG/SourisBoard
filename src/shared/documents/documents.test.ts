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
  canvasErrorKey,
  canvasesApi,
  createCanvas,
  createDrawing,
  deleteCanvas,
  deleteDrawing,
  documentErrorKey,
  documentPathForTitle,
  drawingErrorKey,
  drawingsApi,
  listCanvases,
  listDrawings,
  readCanvas,
  readDrawing,
  renameCanvas,
  renameDrawing,
  saveCanvas,
  saveDrawing,
} from "@/shared/documents/documents";

beforeEach(() => {
  invokeMock.mockReset();
});

describe("drawing API wrappers", () => {
  it("forwards every drawing command and its arguments", async () => {
    invokeMock.mockResolvedValue(undefined);

    await listDrawings();
    await createDrawing("Sketch");
    await readDrawing("drawings/sketch.excalidraw");
    await saveDrawing("drawings/sketch.excalidraw", '{"elements":[]}', 42);
    await saveDrawing("drawings/sketch.excalidraw", '{"elements":[]}', null);
    await deleteDrawing("drawings/sketch.excalidraw");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "list_drawings");
    expect(invokeMock).toHaveBeenNthCalledWith(2, "create_drawing", {
      title: "Sketch",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, "read_drawing", {
      path: "drawings/sketch.excalidraw",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(4, "save_drawing", {
      path: "drawings/sketch.excalidraw",
      content: '{"elements":[]}',
      expectedMtime: 42,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(5, "save_drawing", {
      path: "drawings/sketch.excalidraw",
      content: '{"elements":[]}',
      expectedMtime: null,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(6, "delete_drawing", {
      path: "drawings/sketch.excalidraw",
    });
  });

  it("returns drawing payloads unchanged", async () => {
    const summary = {
      path: "drawings/sketch.excalidraw",
      title: "Sketch",
      mtime: 10,
    };
    const document = {
      path: summary.path,
      title: summary.title,
      content: '{"type":"excalidraw"}',
      mtime: summary.mtime,
    };
    const saved = { mtime: 11 };

    invokeMock
      .mockResolvedValueOnce([summary])
      .mockResolvedValueOnce(document)
      .mockResolvedValueOnce(document)
      .mockResolvedValueOnce(saved);

    await expect(listDrawings()).resolves.toEqual([summary]);
    await expect(createDrawing("Sketch")).resolves.toBe(document);
    await expect(readDrawing(summary.path)).resolves.toBe(document);
    await expect(saveDrawing(summary.path, document.content, 10)).resolves.toBe(
      saved,
    );
  });

  it("exposes the same functions on the drawingsApi object", () => {
    expect(drawingsApi.listDrawings).toBe(listDrawings);
    expect(drawingsApi.createDrawing).toBe(createDrawing);
    expect(drawingsApi.readDrawing).toBe(readDrawing);
    expect(drawingsApi.saveDrawing).toBe(saveDrawing);
    expect(drawingsApi.deleteDrawing).toBe(deleteDrawing);
    expect(drawingsApi.renameDrawing).toBe(renameDrawing);
  });
});

describe("canvas API wrappers", () => {
  it("forwards every canvas command and its arguments", async () => {
    invokeMock.mockResolvedValue(undefined);

    await listCanvases();
    await createCanvas("Board");
    await readCanvas("canvases/board.canvas.json");
    await saveCanvas("canvases/board.canvas.json", '{"nodes":[]}', 7);
    await saveCanvas("canvases/board.canvas.json", '{"nodes":[]}', null);
    await deleteCanvas("canvases/board.canvas.json");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "list_canvases");
    expect(invokeMock).toHaveBeenNthCalledWith(2, "create_canvas", {
      title: "Board",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, "read_canvas", {
      path: "canvases/board.canvas.json",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(4, "save_canvas", {
      path: "canvases/board.canvas.json",
      content: '{"nodes":[]}',
      expectedMtime: 7,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(5, "save_canvas", {
      path: "canvases/board.canvas.json",
      content: '{"nodes":[]}',
      expectedMtime: null,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(6, "delete_canvas", {
      path: "canvases/board.canvas.json",
    });
  });

  it("exposes the same functions on the canvasesApi object", () => {
    expect(canvasesApi.listCanvases).toBe(listCanvases);
    expect(canvasesApi.createCanvas).toBe(createCanvas);
    expect(canvasesApi.readCanvas).toBe(readCanvas);
    expect(canvasesApi.saveCanvas).toBe(saveCanvas);
    expect(canvasesApi.deleteCanvas).toBe(deleteCanvas);
    expect(canvasesApi.renameCanvas).toBe(renameCanvas);
  });
});

describe("documentErrorKey", () => {
  it.each([
    ["content_conflict", "contentConflict"],
    ["invalid_content", "invalidContent"],
    ["invalid_name", "invalidName"],
    ["io_error", "ioError"],
    ["path_not_found", "pathNotFound"],
    ["permission_denied", "permissionDenied"],
    ["not_tauri", "notTauri"],
  ])("maps %s to %s", (code, key) => {
    expect(documentErrorKey(code)).toBe(key);
  });

  it("normalizes Error instances and falls back to a generic key", () => {
    expect(documentErrorKey(new Error("content_conflict"))).toBe("contentConflict");
    expect(documentErrorKey(new Error("invalid_content"))).toBe("invalidContent");
    expect(documentErrorKey("unexpected_failure")).toBe("generic");
    expect(documentErrorKey(42)).toBe("generic");
    expect(documentErrorKey(null)).toBe("generic");
    expect(documentErrorKey(undefined)).toBe("generic");
  });

  it("keeps the drawing and canvas aliases in sync", () => {
    expect(drawingErrorKey).toBe(documentErrorKey);
    expect(canvasErrorKey).toBe(documentErrorKey);
  });
});

describe("documentPathForTitle", () => {
  it("preserves parent directories and builds a slugged path", () => {
    expect(
      documentPathForTitle(
        "drawings/nested/sketch.excalidraw",
        "Café Architecture!",
        ".excalidraw",
      ),
    ).toBe("drawings/nested/cafe-architecture.excalidraw");

    expect(
      documentPathForTitle("alpha.canvas.json", "Sprint Plan", ".canvas.json"),
    ).toBe("sprint-plan.canvas.json");
  });

  it("strips duplicate extension suffixes and falls back to untitled", () => {
    expect(
      documentPathForTitle(
        "drawings/old.excalidraw",
        "New Sketch.excalidraw",
        ".excalidraw",
      ),
    ).toBe("drawings/new-sketch.excalidraw");

    expect(
      documentPathForTitle("canvases/old.canvas.json", "   ", ".canvas.json"),
    ).toBe("canvases/untitled.canvas.json");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mergeDrawingSceneExtras,
  parseDrawing,
  parseDrawingScene,
  serializeDrawingExtras,
  type ParsedDrawingScene,
} from "@/features/drawings/lib/drawingScene";

const invokeMock = vi.hoisted(() =>
  vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

type DrawingSceneAsyncExports = {
  parseDrawingSceneAsync?: (content: string) => Promise<ParsedDrawingScene | null>;
  mergeDrawingSceneExtrasAsync?: (
    serialized: string,
    extras: Record<string, unknown>,
  ) => Promise<string>;
};

async function loadDrawingSceneModule(): Promise<DrawingSceneAsyncExports> {
  return (await import("@/features/drawings/lib/drawingScene")) as unknown as DrawingSceneAsyncExports;
}

function enterTauri(): void {
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
}

function leaveTauri(): void {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
}

beforeEach(() => {
  leaveTauri();
  vi.resetModules();
  invokeMock.mockReset();
});

afterEach(() => {
  leaveTauri();
  vi.restoreAllMocks();
});

const scene = {
  type: "excalidraw",
  version: 2,
  source: "sourisboard",
  elements: [
    { id: "rect-1", type: "rectangle", x: 10, y: 20 },
    { id: "text-1", type: "text", x: 40, y: 60 },
  ],
  appState: {
    viewBackgroundColor: "#ffffff",
    gridSize: 20,
  },
  files: {
    "file-1": { mimeType: "image/png", id: "file-1", dataURL: "data:image/png" },
  },
  customMeta: { board: "alpha", revision: 3 },
};

function serialize(value: unknown): string {
  return JSON.stringify(value);
}

describe("parseDrawingScene", () => {
  it.each(["", "   ", "\n\t "])(
    "returns a fresh empty scene for blank content (%j)",
    (content) => {
      const parsed = parseDrawingScene(content);

      expect(parsed).not.toBeNull();
      expect(parsed?.initialData).toEqual({
        elements: [],
        appState: {},
        files: {},
      });
      expect(parsed?.extras).toEqual({});
    },
  );

  it("preserves elements, app state, files, and unknown root metadata", () => {
    const parsed = parseDrawingScene(serialize(scene));

    expect(parsed).not.toBeNull();
    expect(parsed?.initialData.elements).toEqual(scene.elements);
    expect(parsed?.initialData.appState).toEqual(scene.appState);
    expect(parsed?.initialData.files).toEqual(scene.files);
    expect(parsed?.initialData.type).toBe("excalidraw");
    expect(parsed?.initialData.version).toBe(2);
    expect(parsed?.initialData.source).toBe("sourisboard");
    expect(parsed?.extras).toEqual({ customMeta: { board: "alpha", revision: 3 } });
  });

  it("defaults missing collections without discarding the rest of the scene", () => {
    const parsed = parseDrawingScene(
      serialize({ type: "excalidraw", version: 2, source: "test" }),
    );

    expect(parsed?.initialData).toMatchObject({
      type: "excalidraw",
      version: 2,
      source: "test",
      elements: [],
      files: {},
    });
    expect(parsed?.initialData.appState).toBeUndefined();
    expect(parsed?.extras).toEqual({});
  });

  it("treats explicit null collections as empty", () => {
    const parsed = parseDrawingScene(
      serialize({ elements: null, appState: null, files: null }),
    );

    expect(parsed?.initialData.elements).toEqual([]);
    expect(parsed?.initialData.appState).toBeNull();
    expect(parsed?.initialData.files).toEqual({});
  });

  it.each([
    ["invalid JSON", "{not json"],
    ["a JSON array", serialize([])],
    ["a JSON primitive", serialize("scene")],
    ["a JSON number", serialize(12)],
    ["JSON null", "null"],
    ["elements that are not an array", serialize({ elements: {} })],
    ["appState that is not an object", serialize({ appState: [] })],
    ["files that are not an object", serialize({ files: [] })],
  ])("returns null for %s", (_label, content) => {
    expect(parseDrawingScene(content)).toBeNull();
  });

  it("exports parseDrawing as an alias", () => {
    expect(parseDrawing).toBe(parseDrawingScene);
  });
});

describe("mergeDrawingSceneExtras", () => {
  it("returns the original serialized string when there are no extras", () => {
    const serialized = serialize(scene);

    expect(mergeDrawingSceneExtras(serialized, {})).toBe(serialized);
  });

  it("adds extra root metadata without losing scene fields", () => {
    const serialized = serialize({ ...scene, customMeta: undefined });

    const merged = mergeDrawingSceneExtras(serialized, {
      customMeta: { board: "beta", revision: 4 },
      another: ["value"],
    });
    const parsed = JSON.parse(merged) as Record<string, unknown>;

    expect(parsed.elements).toEqual(scene.elements);
    expect(parsed.appState).toEqual(scene.appState);
    expect(parsed.files).toEqual(scene.files);
    expect(parsed.customMeta).toEqual({ board: "beta", revision: 4 });
    expect(parsed.another).toEqual(["value"]);
  });

  it("does not let extras overwrite known scene fields", () => {
    const serialized = serialize(scene);

    const parsed = JSON.parse(
      mergeDrawingSceneExtras(serialized, {
        version: 99,
        source: "overwritten",
        elements: [],
        custom: true,
      }),
    ) as Record<string, unknown>;

    expect(parsed.version).toBe(2);
    expect(parsed.source).toBe("sourisboard");
    expect(parsed.elements).toEqual(scene.elements);
    expect(parsed.custom).toBe(true);
  });

  it("keeps unknown metadata when extras are merged back into parsed output", () => {
    const parsed = parseDrawingScene(serialize(scene));
    if (!parsed) {
      throw new Error("expected a parsed scene");
    }

    const roundTripped = parseDrawingScene(
      mergeDrawingSceneExtras(
        JSON.stringify(parsed.initialData),
        parsed.extras,
      ),
    );

    expect(roundTripped?.initialData.elements).toEqual(scene.elements);
    expect(roundTripped?.extras).toEqual(parsed.extras);
  });

  it("leaves unparseable serialized content untouched", () => {
    expect(mergeDrawingSceneExtras("not json", { custom: true })).toBe("not json");
  });

  it("exports serializeDrawingExtras as an alias", () => {
    expect(serializeDrawingExtras).toBe(mergeDrawingSceneExtras);
  });
});

describe("drawing scene IPC bridges", () => {
  it("invokes parse_drawing_scene with the content in Tauri", async () => {
    enterTauri();
    const { parseDrawingSceneAsync } = await loadDrawingSceneModule();

    expect(typeof parseDrawingSceneAsync).toBe("function");

    const content = serialize(scene);
    const parsedScene: ParsedDrawingScene = {
      initialData: scene as unknown as ParsedDrawingScene["initialData"],
      extras: { customMeta: scene.customMeta },
    };
    invokeMock.mockResolvedValueOnce(parsedScene);

    const parsed = await parseDrawingSceneAsync!(content);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("parse_drawing_scene", { content });
    expect(parsed).toEqual(parsedScene);
  });

  it("invokes merge_drawing_scene_extras with the serialized scene and extras in Tauri", async () => {
    enterTauri();
    const { mergeDrawingSceneExtrasAsync } = await loadDrawingSceneModule();

    expect(typeof mergeDrawingSceneExtrasAsync).toBe("function");

    const serialized = serialize(scene);
    const extras = { customMeta: { board: "gamma" } };
    const merged = serialize({ ...scene, ...extras });
    invokeMock.mockResolvedValueOnce(merged);

    const result = await mergeDrawingSceneExtrasAsync!(serialized, extras);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("merge_drawing_scene_extras", {
      serialized,
      extras,
    });
    expect(result).toBe(merged);
  });

  it("falls back to the local parser and merger outside Tauri", async () => {
    const { parseDrawingSceneAsync, mergeDrawingSceneExtrasAsync } =
      await loadDrawingSceneModule();
    const serialized = serialize(scene);
    const extras = { customMeta: { board: "delta" } };

    const parsed = await parseDrawingSceneAsync!(serialized);
    const merged = await mergeDrawingSceneExtrasAsync!(serialized, extras);

    expect(invokeMock).not.toHaveBeenCalled();
    expect(parsed).toEqual(parseDrawingScene(serialized));
    expect(merged).toBe(mergeDrawingSceneExtras(serialized, extras));
  });
});

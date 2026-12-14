import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CANVAS_VERSION,
  createCanvasId,
  emptyCanvasScene,
  parseCanvas,
  parseCanvasScene,
  serializeCanvas,
  serializeCanvasScene,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type CanvasScene,
} from "@/features/canvas/lib/canvasScene";

const invokeMock = vi.hoisted(() =>
  vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

type CanvasAsyncExports = {
  parseCanvasSceneAsync?: (content: string) => Promise<CanvasScene | null>;
  serializeCanvasSceneAsync?: (
    nodes: readonly CanvasNodeRecord[],
    edges: readonly CanvasEdgeRecord[],
  ) => Promise<string>;
};

async function loadCanvasSceneModule(): Promise<CanvasAsyncExports> {
  return (await import("@/features/canvas/lib/canvasScene")) as unknown as CanvasAsyncExports;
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

function serialize(value: unknown): string {
  return JSON.stringify(value);
}

const nodes: CanvasNodeRecord[] = [
  {
    id: "note_1",
    type: "note",
    position: { x: 12, y: 34 },
    data: { label: "Alpha", title: "Alpha", path: "notes/alpha.md" },
  },
  {
    id: "drawing_1",
    type: "drawing",
    position: { x: 100, y: 200 },
    data: {
      label: "Sketch",
      title: "Sketch",
      path: "drawings/sketch.excalidraw",
      color: "red",
    },
  },
];

const edges: CanvasEdgeRecord[] = [
  { id: "edge_1", source: "note_1", target: "drawing_1" },
  { id: "edge_2", source: "drawing_1", target: "note_1" },
];

beforeEach(() => {
  leaveTauri();
  vi.resetModules();
  invokeMock.mockReset();
});

afterEach(() => {
  leaveTauri();
  vi.unstubAllGlobals();
});

describe("emptyCanvasScene", () => {
  it("returns a fresh empty scene with the current version", () => {
    const first = emptyCanvasScene();
    const second = emptyCanvasScene();

    expect(first).toEqual({ version: CANVAS_VERSION, nodes: [], edges: [] });
    expect(first).not.toBe(second);
    expect(first.nodes).not.toBe(second.nodes);
    expect(first.edges).not.toBe(second.edges);
  });
});

describe("parseCanvasScene", () => {
  it.each(["", "   ", "\r\n\t"])(
    "returns an empty scene for blank content (%j)",
    (content) => {
      expect(parseCanvasScene(content)).toEqual(emptyCanvasScene());
    },
  );

  it("preserves valid nodes, edges, positions, data, and version", () => {
    const parsed = parseCanvasScene(
      serialize({ version: 7, nodes, edges, ignoredRoot: "value" }),
    );

    expect(parsed).toEqual({ version: 7, nodes, edges });
    expect(parsed?.nodes[1]?.data).toEqual({
      label: "Sketch",
      title: "Sketch",
      path: "drawings/sketch.excalidraw",
      color: "red",
    });
  });

  it("defaults the version when it is missing or not a finite number", () => {
    expect(parseCanvasScene(serialize({ nodes, edges }))?.version).toBe(
      CANVAS_VERSION,
    );
    expect(
      parseCanvasScene(serialize({ version: "2", nodes: [], edges: [] }))?.version,
    ).toBe(CANVAS_VERSION);
  });

  it("accepts null collections as empty collections", () => {
    expect(parseCanvasScene(serialize({ nodes: null, edges: null }))).toEqual({
      version: CANVAS_VERSION,
      nodes: [],
      edges: [],
    });
  });

  it.each([
    ["invalid JSON", "{"],
    ["a JSON array", serialize([])],
    ["a JSON string", serialize("canvas")],
    ["JSON null", "null"],
    ["nodes that are not an array", serialize({ nodes: {} })],
    ["edges that are not an array", serialize({ edges: "nope" })],
  ])("returns null for %s", (_label, content) => {
    expect(parseCanvasScene(content)).toBeNull();
  });

  it("filters malformed nodes and keeps the remaining valid nodes", () => {
    const parsed = parseCanvasScene(
      serialize({
        nodes: [
          ...nodes,
          { id: "", type: "note", position: { x: 0, y: 0 } },
          { id: "bad-type", type: "image", position: { x: 0, y: 0 } },
          { id: "bad-x", type: "note", position: { x: "0", y: 0 } },
          { id: "bad-y", type: "note", position: { x: 0, y: null } },
          { id: "missing-position", type: "note" },
          { id: "not-an-object", type: null },
          { id: "note_1", type: "note", position: { x: 1, y: 2 } },
        ],
        edges: [],
      }),
    );

    expect(parsed?.nodes.map((node) => node.id)).toEqual(["note_1", "drawing_1"]);
    expect(parsed?.nodes[0]?.position).toEqual({ x: 12, y: 34 });
  });

  it("drops non-finite positions", () => {
    const parsed = parseCanvasScene(
      '{"nodes":[{"id":"n1","type":"note","position":{"x":1e999,"y":0}},{"id":"n2","type":"note","position":{"x":0,"y":-1e999}}]}',
    );

    expect(parsed?.nodes).toEqual([]);
  });

  it("sanitizes node data without discarding unknown keys", () => {
    const parsed = parseCanvasScene(
      serialize({
        nodes: [
          {
            id: "n1",
            type: "note",
            position: { x: 0, y: 0 },
            data: { label: 5, title: null, path: ["x"], extra: true },
          },
          {
            id: "n2",
            type: "note",
            position: { x: 1, y: 1 },
            data: "not-an-object",
          },
        ],
        edges: [],
      }),
    );

    expect(parsed?.nodes[0]?.data).toEqual({ extra: true });
    expect(parsed?.nodes[1]?.data).toEqual({});
  });

  it("filters edges whose endpoints are missing and de-duplicates ids", () => {
    const parsed = parseCanvasScene(
      serialize({
        nodes,
        edges: [
          ...edges,
          { id: "edge_1", source: "drawing_1", target: "note_1" },
          { id: "missing-source", source: "ghost", target: "note_1" },
          { id: "missing-target", source: "note_1", target: "ghost" },
          { id: "", source: "note_1", target: "drawing_1" },
          { id: "bad-source", source: 1, target: "drawing_1" },
          { id: "not-an-object" },
        ],
      }),
    );

    expect(parsed?.edges).toEqual(edges);
  });

  it("ignores edges when no nodes are present", () => {
    const parsed = parseCanvasScene(
      serialize({ nodes: [], edges: [edges[0]] }),
    );

    expect(parsed?.edges).toEqual([]);
  });

  it("exports parseCanvas as an alias", () => {
    expect(parseCanvas).toBe(parseCanvasScene);
  });
});

describe("serializeCanvasScene", () => {
  it("serializes only the persisted node and edge fields", () => {
    const noisyNodes = nodes.map((node) => ({
      ...node,
      selected: true,
      measured: { width: 10, height: 20 },
    }));
    const noisyEdges = edges.map((edge) => ({
      ...edge,
      animated: true,
      style: { stroke: "red" },
    }));

    const serialized = serializeCanvasScene(noisyNodes, noisyEdges);
    const parsed = JSON.parse(serialized) as Record<string, unknown>;

    expect(parsed).toEqual({
      version: CANVAS_VERSION,
      nodes: [
        {
          id: "note_1",
          type: "note",
          position: { x: 12, y: 34 },
          data: nodes[0]?.data,
        },
        {
          id: "drawing_1",
          type: "drawing",
          position: { x: 100, y: 200 },
          data: nodes[1]?.data,
        },
      ],
      edges: [
        { id: "edge_1", source: "note_1", target: "drawing_1" },
        { id: "edge_2", source: "drawing_1", target: "note_1" },
      ],
    });
  });

  it("round-trips through parseCanvasScene", () => {
    const serialized = serializeCanvasScene(nodes, edges);

    expect(parseCanvasScene(serialized)).toEqual({
      version: CANVAS_VERSION,
      nodes,
      edges,
    });
  });

  it("exports serializeCanvas as an alias", () => {
    expect(serializeCanvas).toBe(serializeCanvasScene);
  });
});

describe("createCanvasId", () => {
  it("uses crypto.randomUUID when it is available", () => {
    vi.stubGlobal("crypto", {
      randomUUID: () => "00000000-0000-4000-8000-000000000000",
    });

    expect(createCanvasId("node")).toBe(
      "node_00000000-0000-4000-8000-000000000000",
    );
  });

  it("falls back to a timestamp and random suffix when randomUUID is unavailable", () => {
    vi.stubGlobal("crypto", {});

    const first = createCanvasId("edge");
    const second = createCanvasId("edge");

    expect(first).toMatch(/^edge_[a-z0-9]+_[a-z0-9]{10}$/);
    expect(second).toMatch(/^edge_[a-z0-9]+_[a-z0-9]{10}$/);
    expect(first).not.toBe(second);
  });
});

describe("canvas scene IPC bridges", () => {
  it("invokes parse_canvas_scene with the content in Tauri", async () => {
    enterTauri();
    const { parseCanvasSceneAsync } = await loadCanvasSceneModule();

    expect(typeof parseCanvasSceneAsync).toBe("function");

    const content = serialize({ version: CANVAS_VERSION, nodes, edges });
    const scene: CanvasScene = { version: CANVAS_VERSION, nodes, edges };
    invokeMock.mockResolvedValueOnce(scene);

    const parsed = await parseCanvasSceneAsync!(content);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("parse_canvas_scene", { content });
    expect(parsed).toEqual(scene);
  });

  it("invokes serialize_canvas_scene with the nodes and edges in Tauri", async () => {
    enterTauri();
    const { serializeCanvasSceneAsync } = await loadCanvasSceneModule();

    expect(typeof serializeCanvasSceneAsync).toBe("function");

    const serialized = serializeCanvasScene(nodes, edges);
    invokeMock.mockResolvedValueOnce(serialized);

    const result = await serializeCanvasSceneAsync!(nodes, edges);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("serialize_canvas_scene", {
      nodes,
      edges,
    });
    expect(result).toBe(serialized);
  });

  it("falls back to the local parser and serializer outside Tauri", async () => {
    const { parseCanvasSceneAsync, serializeCanvasSceneAsync } =
      await loadCanvasSceneModule();
    const content = serialize({ version: CANVAS_VERSION, nodes, edges });

    const parsed = await parseCanvasSceneAsync!(content);
    const serialized = await serializeCanvasSceneAsync!(nodes, edges);

    expect(invokeMock).not.toHaveBeenCalled();
    expect(parsed).toEqual(parseCanvasScene(content));
    expect(serialized).toBe(serializeCanvasScene(nodes, edges));
  });
});

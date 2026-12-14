import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  layoutGraph,
  type GraphEdge,
  type GraphLayout,
  type GraphLayoutOptions,
  type GraphNode,
} from "@/features/graph/graph";

const invokeMock = vi.hoisted(() =>
  vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

type GraphAsyncExports = {
  getGraphLayout?: (
    nodes: readonly GraphNode[],
    edges: readonly GraphEdge[],
    options?: GraphLayoutOptions,
  ) => Promise<GraphLayout>;
};

async function loadGraphModule(): Promise<GraphAsyncExports> {
  return (await import("@/features/graph/graph")) as unknown as GraphAsyncExports;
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

const nodes: GraphNode[] = [
  { id: "alpha", path: "notes/alpha.md", title: "Alpha" },
  { id: "beta", path: "notes/beta.md", title: "Beta" },
];

const edges: GraphEdge[] = [{ source: "alpha", target: "beta" }];

const options: GraphLayoutOptions = {
  width: 800,
  height: 480,
  padding: 40,
  iterations: 25,
};

beforeEach(() => {
  leaveTauri();
  vi.resetModules();
  invokeMock.mockReset();
});

afterEach(() => {
  leaveTauri();
  vi.restoreAllMocks();
});

describe("getGraphLayout", () => {
  it("invokes get_graph_layout with the nodes, edges, and options payload", async () => {
    enterTauri();
    const { getGraphLayout } = await loadGraphModule();

    expect(typeof getGraphLayout).toBe("function");

    invokeMock.mockResolvedValueOnce([
      { id: "alpha", x: 1, y: 2 },
      { id: "beta", x: 3, y: 4 },
    ]);

    const layout = await getGraphLayout!(nodes, edges, options);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("get_graph_layout", {
      nodes,
      edges,
      options,
    });
    expect(layout).toBeInstanceOf(Map);
    expect(Object.fromEntries(layout)).toEqual({
      alpha: { x: 1, y: 2 },
      beta: { x: 3, y: 4 },
    });
  });

  it("defaults the options payload to an empty object", async () => {
    enterTauri();
    const { getGraphLayout } = await loadGraphModule();

    invokeMock.mockResolvedValueOnce([]);

    await getGraphLayout!(nodes, edges);

    expect(invokeMock).toHaveBeenCalledWith("get_graph_layout", {
      nodes,
      edges,
      options: {},
    });
  });

  it("returns an empty Map when the backend resolves no points", async () => {
    enterTauri();
    const { getGraphLayout } = await loadGraphModule();

    invokeMock.mockResolvedValueOnce([]);

    const layout = await getGraphLayout!(nodes, edges, options);

    expect(layout).toBeInstanceOf(Map);
    expect(layout.size).toBe(0);
  });

  it("propagates backend failures while running in Tauri", async () => {
    enterTauri();
    const { getGraphLayout } = await loadGraphModule();

    invokeMock.mockRejectedValueOnce(new Error("layout_failed"));

    await expect(getGraphLayout!(nodes, edges, options)).rejects.toThrow(
      "layout_failed",
    );
  });

  it("falls back to the local layout outside Tauri without invoking IPC", async () => {
    const { getGraphLayout } = await loadGraphModule();

    expect(typeof getGraphLayout).toBe("function");

    const layout = await getGraphLayout!(nodes, edges, options);

    expect(invokeMock).not.toHaveBeenCalled();
    expect(layout).toBeInstanceOf(Map);
    expect(Object.fromEntries(layout)).toEqual(
      Object.fromEntries(layoutGraph(nodes, edges, options)),
    );
  });
});

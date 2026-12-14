import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as GraphModule from "@/features/graph/graph";
import type { GraphData } from "@/features/graph/graph";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import { GraphWorkspace } from "@/features/graph/GraphWorkspace";

const graphMock = vi.hoisted(() => ({
  getGraph: vi.fn<() => Promise<GraphData>>(),
}));

vi.mock("@/features/graph/graph", async (importOriginal) => {
  const actual = await importOriginal<typeof GraphModule>();

  return {
    ...actual,
    graphApi: {
      ...actual.graphApi,
      getGraph: graphMock.getGraph,
    },
  };
});

const vault: VaultSummary = {
  id: "vault-1",
  name: "Product notes",
  path: "/home/souris/Vaults/Product",
  lastOpenedAt: "2026-01-15T10:00:00.000Z",
};

const graph: GraphData = {
  nodes: [
    { id: "alpha", path: "notes/alpha.md", title: "Alpha" },
    { id: "beta", path: "notes/beta.md", title: "Beta" },
    { id: "gamma", path: "notes/gamma.md", title: "Gamma" },
  ],
  edges: [
    { source: "alpha", target: "beta" },
    { source: "beta", target: "gamma" },
  ],
};

const VIEW_WIDTH = 960;
const VIEW_HEIGHT = 600;

interface ViewTransform {
  x: number;
  y: number;
  scale: number;
}

function readView(svg: SVGSVGElement): ViewTransform {
  const groups = Array.from(svg.querySelectorAll("g[transform]"));
  const transformGroup = groups.find((group) =>
    /translate\(-?[\d.]+ -?[\d.]+\) scale\(-?[\d.]+\)/.test(
      group.getAttribute("transform") ?? "",
    ),
  );

  if (!transformGroup) {
    throw new Error("Graph transform group was not rendered");
  }

  const match = /translate\((-?[\d.]+) (-?[\d.]+)\) scale\((-?[\d.]+)\)/.exec(
    transformGroup.getAttribute("transform") ?? "",
  );

  if (!match) {
    throw new Error("Graph transform could not be parsed");
  }

  return {
    x: Number(match[1]),
    y: Number(match[2]),
    scale: Number(match[3]),
  };
}

function stubViewport(svg: SVGSVGElement): void {
  vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: VIEW_WIDTH,
    bottom: VIEW_HEIGHT,
    width: VIEW_WIDTH,
    height: VIEW_HEIGHT,
    toJSON: () => ({}),
  } as DOMRect);
}

function dispatchWheel(
  svg: SVGSVGElement,
  init: { clientX: number; clientY: number; deltaY: number },
): WheelEvent {
  const event = new WheelEvent("wheel", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  svg.dispatchEvent(event);
  return event;
}

async function renderGraph(): Promise<SVGSVGElement> {
  render(<GraphWorkspace vault={vault} />);
  const svg = await screen.findByRole("group", { name: "Notes link graph" });
  return svg as unknown as SVGSVGElement;
}

beforeEach(async () => {
  graphMock.getGraph.mockReset();
  graphMock.getGraph.mockResolvedValue(graph);
  localStorage.clear();
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  localStorage.clear();
  await i18n.changeLanguage("en");
});

describe("GraphWorkspace", () => {
  it("prevents the native wheel gesture and zooms around the cursor", async () => {
    const svg = await renderGraph();
    stubViewport(svg);

    const before = readView(svg);
    expect(before).toEqual({ x: 0, y: 0, scale: 1 });

    let wheel!: WheelEvent;
    act(() => {
      wheel = dispatchWheel(svg, {
        clientX: VIEW_WIDTH / 2,
        clientY: VIEW_HEIGHT / 2,
        deltaY: -100,
      });
    });

    expect(wheel.defaultPrevented).toBe(true);

    await waitFor(() => {
      expect(readView(svg).scale).toBeCloseTo(1.2);
    });

    const after = readView(svg);
    const cursorX = VIEW_WIDTH / 2;
    const cursorY = VIEW_HEIGHT / 2;
    const worldBeforeX = (cursorX - before.x) / before.scale;
    const worldBeforeY = (cursorY - before.y) / before.scale;
    const worldAfterX = (cursorX - after.x) / after.scale;
    const worldAfterY = (cursorY - after.y) / after.scale;

    expect(worldAfterX).toBeCloseTo(worldBeforeX, 5);
    expect(worldAfterY).toBeCloseTo(worldBeforeY, 5);
  });

  it("keeps the cursor anchored across successive zoom steps without jitter", async () => {
    const svg = await renderGraph();
    stubViewport(svg);

    const cursorX = 240;
    const cursorY = 150;
    const worldPointX = cursorX;
    const worldPointY = cursorY;

    for (const expectedScale of [1.2, 1.44, 1.728]) {
      act(() => {
        dispatchWheel(svg, { clientX: cursorX, clientY: cursorY, deltaY: -100 });
      });

      await waitFor(() => {
        expect(readView(svg).scale).toBeCloseTo(expectedScale, 3);
      });

      const view = readView(svg);
      expect((cursorX - view.x) / view.scale).toBeCloseTo(worldPointX, 4);
      expect((cursorY - view.y) / view.scale).toBeCloseTo(worldPointY, 4);
    }

    for (let step = 0; step < 12; step += 1) {
      act(() => {
        dispatchWheel(svg, { clientX: cursorX, clientY: cursorY, deltaY: -100 });
      });
    }

    await waitFor(() => {
      expect(readView(svg).scale).toBeCloseTo(3, 3);
    });

    for (let step = 0; step < 24; step += 1) {
      act(() => {
        dispatchWheel(svg, { clientX: cursorX, clientY: cursorY, deltaY: 100 });
      });
    }

    await waitFor(() => {
      expect(readView(svg).scale).toBeCloseTo(0.35, 3);
    });
  });
});

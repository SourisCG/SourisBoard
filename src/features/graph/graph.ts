import { errorCode, invoke, isTauri } from "@/shared/lib/tauri";

export interface GraphNode {
  id: string;
  path: string;
  title: string;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type Graph = GraphData;

export function getGraph(): Promise<GraphData> {
  return invoke<GraphData>("get_graph");
}

export const graphApi = {
  getGraph,
};

const GRAPH_ERROR_KEYS: Record<string, string> = {
  database_error: "databaseError",
  unsupported_schema: "unsupportedSchema",
  io_error: "ioError",
  vault_not_found: "vaultNotFound",
  not_tauri: "notTauri",
};

export function graphErrorKey(error: unknown): string {
  return GRAPH_ERROR_KEYS[errorCode(error)] ?? "generic";
}

export interface GraphLayoutPoint {
  x: number;
  y: number;
}

export type GraphLayout = Map<string, GraphLayoutPoint>;

export interface GraphLayoutOptions {
  width?: number;
  height?: number;
  padding?: number;
  iterations?: number;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const DEFAULT_WIDTH = 960;
const DEFAULT_HEIGHT = 600;
const DEFAULT_PADDING = 72;
const MAX_RADIUS = 22;
const MIN_RADIUS = 7;

export function graphNodeRadius(degree: number): number {
  const safeDegree = Number.isFinite(degree) ? Math.max(0, degree) : 0;
  return Math.min(MAX_RADIUS, MIN_RADIUS + Math.sqrt(safeDegree) * 3.2);
}

export function layoutGraph(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  options: GraphLayoutOptions = {},
): GraphLayout {
  const width = options.width ?? DEFAULT_WIDTH;
  const height = options.height ?? DEFAULT_HEIGHT;
  const padding = options.padding ?? DEFAULT_PADDING;
  const result: GraphLayout = new Map();

  if (nodes.length === 0) {
    return result;
  }

  if (nodes.length === 1) {
    const only = nodes[0];
    if (only) {
      result.set(only.id, { x: width / 2, y: height / 2 });
    }
    return result;
  }

  const count = nodes.length;
  const indexById = new Map<string, number>();
  nodes.forEach((node, index) => {
    indexById.set(node.id, index);
  });

  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  const displacementX = new Float64Array(count);
  const displacementY = new Float64Array(count);
  const springs: Array<[number, number]> = [];
  const springKeys = new Set<string>();
  const radius = Math.min(width, height) * 0.38;

  for (let index = 0; index < count; index += 1) {
    const angle = index * GOLDEN_ANGLE;
    const distance = radius * Math.sqrt((index + 0.5) / count);
    xs[index] = width / 2 + Math.cos(angle) * distance;
    ys[index] = height / 2 + Math.sin(angle) * distance;
  }

  for (const edge of edges) {
    const source = indexById.get(edge.source);
    const target = indexById.get(edge.target);
    if (source === undefined || target === undefined || source === target) {
      continue;
    }
    const key = `${source}:${target}`;
    if (springKeys.has(key)) {
      continue;
    }
    springKeys.add(key);
    springs.push([source, target]);
  }

  const iterations = options.iterations ?? (count > 240 ? 60 : 140);
  const idealDistance = Math.sqrt((width * height) / count) * 0.9;
  const repulsion = idealDistance * idealDistance * 0.55;

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    displacementX.fill(0);
    displacementY.fill(0);

    for (let left = 0; left < count; left += 1) {
      for (let right = left + 1; right < count; right += 1) {
        let dx = (xs[left] ?? 0) - (xs[right] ?? 0);
        let dy = (ys[left] ?? 0) - (ys[right] ?? 0);
        let distanceSquared = dx * dx + dy * dy;
        if (distanceSquared < 0.01) {
          dx = (left - right) * 0.1 + 0.1;
          dy = 0.1;
          distanceSquared = dx * dx + dy * dy;
        }
        const distance = Math.sqrt(distanceSquared);
        const force = repulsion / distanceSquared;
        const fx = (dx / distance) * force;
        const fy = (dy / distance) * force;
        displacementX[left] = (displacementX[left] ?? 0) + fx;
        displacementY[left] = (displacementY[left] ?? 0) + fy;
        displacementX[right] = (displacementX[right] ?? 0) - fx;
        displacementY[right] = (displacementY[right] ?? 0) - fy;
      }
    }

    for (const [source, target] of springs) {
      const dx = (xs[target] ?? 0) - (xs[source] ?? 0);
      const dy = (ys[target] ?? 0) - (ys[source] ?? 0);
      const distance = Math.max(0.01, Math.sqrt(dx * dx + dy * dy));
      const force = ((distance * distance) / idealDistance) * 0.6;
      const fx = (dx / distance) * force;
      const fy = (dy / distance) * force;
      displacementX[source] = (displacementX[source] ?? 0) + fx;
      displacementY[source] = (displacementY[source] ?? 0) + fy;
      displacementX[target] = (displacementX[target] ?? 0) - fx;
      displacementY[target] = (displacementY[target] ?? 0) - fy;
    }

    const progress = iteration / iterations;
    const temperature = Math.max(1, (width / 9) * (1 - progress));

    for (let index = 0; index < count; index += 1) {
      let dispX = displacementX[index] ?? 0;
      let dispY = displacementY[index] ?? 0;
      dispX += (width / 2 - (xs[index] ?? 0)) * 0.01;
      dispY += (height / 2 - (ys[index] ?? 0)) * 0.01;
      const length = Math.sqrt(dispX * dispX + dispY * dispY);
      if (length > 0) {
        const step = Math.min(length, temperature) / length;
        xs[index] = (xs[index] ?? 0) + dispX * step;
        ys[index] = (ys[index] ?? 0) + dispY * step;
      }
    }
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < count; index += 1) {
    const x = xs[index] ?? 0;
    const y = ys[index] ?? 0;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  const innerWidth = Math.max(1, width - padding * 2);
  const innerHeight = Math.max(1, height - padding * 2);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const scale =
    spanX > 0.01 && spanY > 0.01
      ? Math.min(innerWidth / spanX, innerHeight / spanY)
      : 1;
  const offsetX = (width - spanX * scale) / 2 - minX * scale;
  const offsetY = (height - spanY * scale) / 2 - minY * scale;

  for (let index = 0; index < count; index += 1) {
    const node = nodes[index];
    if (!node) {
      continue;
    }
    result.set(node.id, {
      x: (xs[index] ?? 0) * scale + offsetX,
      y: (ys[index] ?? 0) * scale + offsetY,
    });
  }

  return result;
}

interface GraphLayoutPointRecord {
  id: string;
  x: number;
  y: number;
}

export async function getGraphLayout(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  options: GraphLayoutOptions = {},
): Promise<GraphLayout> {
  if (isTauri) {
    const points = await invoke<GraphLayoutPointRecord[]>("get_graph_layout", {
      nodes,
      edges,
      options,
    });
    const layout: GraphLayout = new Map();
    for (const point of points) {
      layout.set(point.id, { x: point.x, y: point.y });
    }
    return layout;
  }
  return layoutGraph(nodes, edges, options);
}

import { invoke, isTauri } from "./tauri";

export const CANVAS_VERSION = 1;

export type CanvasNodeKind = "note" | "drawing" | "text";

export interface CanvasNodeData extends Record<string, unknown> {
  label?: string;
  path?: string;
  title?: string;
}

export interface CanvasNodeRecord {
  id: string;
  type: Exclude<CanvasNodeKind, "text">;
  position: { x: number; y: number };
  data: CanvasNodeData;
}

export interface CanvasEdgeRecord {
  id: string;
  source: string;
  target: string;
}

export interface CanvasScene {
  version: number;
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
}

export function emptyCanvasScene(): CanvasScene {
  return { version: CANVAS_VERSION, nodes: [], edges: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseNodeData(value: unknown): CanvasNodeData {
  if (!isRecord(value)) {
    return {};
  }
  const data: CanvasNodeData = { ...value };
  if (typeof value.label !== "string") {
    delete data.label;
  }
  if (typeof value.title !== "string") {
    delete data.title;
  }
  if (typeof value.path !== "string") {
    delete data.path;
  }
  return data;
}

function parseNode(value: unknown): CanvasNodeRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const { id, type, position } = value;
  if (typeof id !== "string" || id.length === 0) {
    return null;
  }
  if (type !== "note" && type !== "drawing" && type !== "text") {
    return null;
  }
  if (
    !isRecord(position) ||
    !isFiniteNumber(position.x) ||
    !isFiniteNumber(position.y)
  ) {
    return null;
  }
  return {
    id,
    type: type as CanvasNodeRecord["type"],
    position: { x: position.x, y: position.y },
    data: parseNodeData(value.data),
  };
}

function parseEdge(value: unknown, nodeIds: Set<string>): CanvasEdgeRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const { id, source, target } = value;
  if (typeof id !== "string" || id.length === 0) {
    return null;
  }
  if (typeof source !== "string" || typeof target !== "string") {
    return null;
  }
  if (!nodeIds.has(source) || !nodeIds.has(target)) {
    return null;
  }
  return { id, source, target };
}

export function parseCanvasScene(content: string): CanvasScene | null {
  const trimmed = content.trim();
  if (!trimmed) {
    return emptyCanvasScene();
  }

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!isRecord(raw)) {
    return null;
  }
  if (raw.nodes != null && !Array.isArray(raw.nodes)) {
    return null;
  }
  if (raw.edges != null && !Array.isArray(raw.edges)) {
    return null;
  }

  const nodes: CanvasNodeRecord[] = [];
  const nodeIds = new Set<string>();
  for (const candidate of raw.nodes ?? []) {
    const node = parseNode(candidate);
    if (node && !nodeIds.has(node.id)) {
      nodeIds.add(node.id);
      nodes.push(node);
    }
  }

  const edges: CanvasEdgeRecord[] = [];
  const edgeIds = new Set<string>();
  for (const candidate of raw.edges ?? []) {
    const edge = parseEdge(candidate, nodeIds);
    if (edge && !edgeIds.has(edge.id)) {
      edgeIds.add(edge.id);
      edges.push(edge);
    }
  }

  return {
    version: isFiniteNumber(raw.version) ? raw.version : CANVAS_VERSION,
    nodes,
    edges,
  };
}

export const parseCanvas = parseCanvasScene;
export const serializeCanvas = serializeCanvasScene;

export function serializeCanvasScene(
  nodes: readonly CanvasNodeRecord[],
  edges: readonly CanvasEdgeRecord[],
): string {
  return JSON.stringify({
    version: CANVAS_VERSION,
    nodes: nodes.map((node) => ({
      id: node.id,
      type: node.type,
      position: { x: node.position.x, y: node.position.y },
      data: node.data,
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
    })),
  });
}

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function createCanvasId(prefix: string): string {
  const cryptoApi = typeof crypto !== "undefined" ? crypto : undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return `${prefix}_${cryptoApi.randomUUID()}`;
  }
  let suffix = "";
  for (let index = 0; index < 10; index += 1) {
    suffix += ID_ALPHABET.charAt(Math.floor(Math.random() * ID_ALPHABET.length));
  }
  return `${prefix}_${Date.now().toString(36)}_${suffix}`;
}

export async function parseCanvasSceneAsync(
  content: string,
): Promise<CanvasScene | null> {
  if (isTauri) {
    return invoke<CanvasScene | null>("parse_canvas_scene", { content });
  }
  return parseCanvasScene(content);
}

export async function serializeCanvasSceneAsync(
  nodes: readonly CanvasNodeRecord[],
  edges: readonly CanvasEdgeRecord[],
): Promise<string> {
  if (isTauri) {
    return invoke<string>("serialize_canvas_scene", { nodes, edges });
  }
  return serializeCanvasScene(nodes, edges);
}

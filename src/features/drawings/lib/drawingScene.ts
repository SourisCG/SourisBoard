import type { ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";

import { invoke, isTauri } from "@/shared/lib/tauri";

export interface ParsedDrawingScene {
  initialData: ExcalidrawInitialDataState;
  extras: Record<string, unknown>;
}

const KNOWN_ROOT_KEYS = new Set([
  "type",
  "version",
  "source",
  "elements",
  "appState",
  "files",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseDrawingScene(content: string): ParsedDrawingScene | null {
  const trimmed = content.trim();
  if (!trimmed) {
    return {
      initialData: { elements: [], appState: {}, files: {} },
      extras: {},
    };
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

  if (raw.elements != null && !Array.isArray(raw.elements)) {
    return null;
  }
  if (raw.appState != null && !isRecord(raw.appState)) {
    return null;
  }
  if (raw.files != null && !isRecord(raw.files)) {
    return null;
  }

  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!KNOWN_ROOT_KEYS.has(key)) {
      extras[key] = value;
    }
  }

  const initialData = {
    ...raw,
    elements: (raw.elements ?? []) as ExcalidrawInitialDataState["elements"],
    appState: raw.appState as ExcalidrawInitialDataState["appState"],
    files: (raw.files ?? {}) as ExcalidrawInitialDataState["files"],
  } as ExcalidrawInitialDataState;

  return { initialData, extras };
}

export const parseDrawing = parseDrawingScene;
export const serializeDrawingExtras = mergeDrawingSceneExtras;

export function mergeDrawingSceneExtras(
  serialized: string,
  extras: Record<string, unknown>,
): string {
  if (Object.keys(extras).length === 0) {
    return serialized;
  }

  try {
    const parsed = JSON.parse(serialized) as Record<string, unknown>;
    return JSON.stringify({ ...extras, ...parsed });
  } catch {
    return serialized;
  }
}

export async function parseDrawingSceneAsync(
  content: string,
): Promise<ParsedDrawingScene | null> {
  if (isTauri) {
    return invoke<ParsedDrawingScene | null>("parse_drawing_scene", { content });
  }
  return parseDrawingScene(content);
}

export async function mergeDrawingSceneExtrasAsync(
  serialized: string,
  extras: Record<string, unknown>,
): Promise<string> {
  if (Object.keys(extras).length === 0) {
    return serialized;
  }
  if (isTauri) {
    return invoke<string>("merge_drawing_scene_extras", { serialized, extras });
  }
  return mergeDrawingSceneExtras(serialized, extras);
}

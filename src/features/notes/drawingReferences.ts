import { invoke, isTauri } from "@/shared/lib/tauri";

export const EXCALIDRAW_REFERENCE_LANGUAGE = "excalidraw";

const FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})(.*)$/;

function isClosingFence(line: string, marker: string): boolean {
  const character = marker.charAt(0);
  if (!character) {
    return false;
  }
  return new RegExp(`^ {0,3}${character}{${marker.length},}\\s*$`).test(line);
}

export function normalizeDrawingReferencePath(value: string): string | null {
  let path = value.replace(/^\uFEFF/, "").trim();
  if (!path) {
    return null;
  }

  path = path.replace(/^file:\s*/i, "").trim();
  if (
    (path.startsWith('"') && path.endsWith('"')) ||
    (path.startsWith("'") && path.endsWith("'")) ||
    (path.startsWith("`") && path.endsWith("`"))
  ) {
    path = path.slice(1, -1).trim();
  }

  path = path
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");

  if (!path || /^[a-zA-Z]:\//.test(path)) {
    return null;
  }

  const segments = path.split("/");
  if (segments.some((segment) => segment === ".." || segment.length === 0)) {
    return null;
  }

  return path;
}

export function drawingTitleFromPath(path: string): string {
  const fileName = path.split("/").pop() ?? path;
  const title = fileName.replace(/\.excalidraw$/i, "").trim();
  return title || path;
}

export function parseDrawingReferences(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const references: string[] = [];
  const seen = new Set<string>();
  let index = 0;

  while (index < lines.length) {
    const opener = FENCE_PATTERN.exec(lines[index] ?? "");
    if (!opener) {
      index += 1;
      continue;
    }

    const marker = opener[1] ?? "";
    const info = (opener[2] ?? "").trim();
    const language = info.split(/\s+/)[0]?.toLowerCase();
    if (language !== EXCALIDRAW_REFERENCE_LANGUAGE) {
      index += 1;
      while (index < lines.length) {
        const line = lines[index] ?? "";
        index += 1;
        if (isClosingFence(line, marker)) {
          break;
        }
      }
      continue;
    }

    let firstContentLine: string | null = null;
    let closed = false;
    index += 1;

    while (index < lines.length) {
      const line = lines[index] ?? "";
      if (isClosingFence(line, marker)) {
        closed = true;
        index += 1;
        break;
      }
      if (firstContentLine === null && line.trim().length > 0) {
        firstContentLine = line;
      }
      index += 1;
    }

    if (firstContentLine !== null) {
      const path = normalizeDrawingReferencePath(firstContentLine);
      if (path && !seen.has(path)) {
        seen.add(path);
        references.push(path);
      }
    }

    if (!closed) {
      break;
    }
  }

  return references;
}

export function formatDrawingReference(path: string): string {
  const normalized = normalizeDrawingReferencePath(path) ?? path.trim();
  return ["```excalidraw", normalized, "```"].join("\n");
}

export function appendDrawingReference(markdown: string, path: string): string {
  const block = formatDrawingReference(path);
  const trimmed = markdown.replace(/\s+$/u, "");
  return trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

export async function parseDrawingReferencesAsync(
  markdown: string,
): Promise<string[]> {
  if (isTauri) {
    return invoke<string[]>("parse_drawing_references", { markdown });
  }
  return parseDrawingReferences(markdown);
}

export async function appendDrawingReferenceAsync(
  markdown: string,
  path: string,
): Promise<string> {
  if (isTauri) {
    return invoke<string>("append_drawing_reference", { markdown, path });
  }
  return appendDrawingReference(markdown, path);
}

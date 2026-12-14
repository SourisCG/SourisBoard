import { errorCode, invoke } from "@/shared/lib/tauri";

export interface FileSummary {
  path: string;
  title: string;
  mtime: number;
}

export interface FileDocument {
  path: string;
  title: string;
  content: string;
  mtime: number;
}

export interface SaveDocumentResult {
  mtime: number;
}

export type DocumentSummary = FileSummary;
export type DocumentFile = FileDocument;
export type DrawingSummary = FileSummary;
export type DrawingDocument = FileDocument;
export type CanvasSummary = FileSummary;
export type CanvasDocument = FileDocument;
export type SaveDrawingResult = SaveDocumentResult;
export type SaveCanvasResult = SaveDocumentResult;

export interface OpenDocumentRequest {
  path: string;
  title: string;
  nonce: number;
}

export function listDrawings(): Promise<FileSummary[]> {
  return invoke<FileSummary[]>("list_drawings");
}

export function createDrawing(
  title: string,
  folder?: string | null,
): Promise<FileDocument> {
  return invoke<FileDocument>("create_drawing", {
    title,
    ...(folder ? { folder } : {}),
  });
}

export function listDrawingFolders(): Promise<string[]> {
  return invoke<string[]>("list_drawing_folders");
}

export function createDrawingFolder(folder: string | null): Promise<string> {
  return invoke<string>("create_drawing_folder", { folder });
}

export function renameDrawingFolder(
  oldFolder: string,
  newFolder: string,
): Promise<void> {
  return invoke<void>("rename_drawing_folder", { oldFolder, newFolder });
}

export function deleteDrawingFolder(folder: string): Promise<void> {
  return invoke<void>("delete_drawing_folder", { folder });
}

export function readDrawing(path: string): Promise<FileDocument> {
  return invoke<FileDocument>("read_drawing", { path });
}

export function saveDrawing(
  path: string,
  content: string,
  expectedMtime: number | null,
): Promise<SaveDocumentResult> {
  return invoke<SaveDocumentResult>("save_drawing", {
    path,
    content,
    expectedMtime,
  });
}

export function deleteDrawing(path: string): Promise<void> {
  return invoke<void>("delete_drawing", { path });
}

export function renameDrawing(
  oldPath: string,
  newPath: string,
): Promise<FileDocument> {
  return invoke<FileDocument>("rename_drawing", { oldPath, newPath });
}

export function listCanvases(): Promise<FileSummary[]> {
  return invoke<FileSummary[]>("list_canvases");
}

export function createCanvas(
  title: string,
  folder?: string | null,
): Promise<FileDocument> {
  return invoke<FileDocument>("create_canvas", {
    title,
    ...(folder ? { folder } : {}),
  });
}

export function listCanvasFolders(): Promise<string[]> {
  return invoke<string[]>("list_canvas_folders");
}

export function createCanvasFolder(folder: string | null): Promise<string> {
  return invoke<string>("create_canvas_folder", { folder });
}

export function renameCanvasFolder(
  oldFolder: string,
  newFolder: string,
): Promise<void> {
  return invoke<void>("rename_canvas_folder", { oldFolder, newFolder });
}

export function deleteCanvasFolder(folder: string): Promise<void> {
  return invoke<void>("delete_canvas_folder", { folder });
}

export function readCanvas(path: string): Promise<FileDocument> {
  return invoke<FileDocument>("read_canvas", { path });
}

export function saveCanvas(
  path: string,
  content: string,
  expectedMtime: number | null,
): Promise<SaveDocumentResult> {
  return invoke<SaveDocumentResult>("save_canvas", {
    path,
    content,
    expectedMtime,
  });
}

export function deleteCanvas(path: string): Promise<void> {
  return invoke<void>("delete_canvas", { path });
}

export function renameCanvas(
  oldPath: string,
  newPath: string,
): Promise<FileDocument> {
  return invoke<FileDocument>("rename_canvas", { oldPath, newPath });
}

export const drawingsApi = {
  listDrawings,
  createDrawing,
  readDrawing,
  saveDrawing,
  deleteDrawing,
  renameDrawing,
  listFolders: listDrawingFolders,
  createFolder: createDrawingFolder,
  renameFolder: renameDrawingFolder,
  deleteFolder: deleteDrawingFolder,
};

export const canvasesApi = {
  listCanvases,
  createCanvas,
  readCanvas,
  saveCanvas,
  deleteCanvas,
  renameCanvas,
  listFolders: listCanvasFolders,
  createFolder: createCanvasFolder,
  renameFolder: renameCanvasFolder,
  deleteFolder: deleteCanvasFolder,
};

export function moveDocumentToFolder(
  currentPath: string,
  destinationFolder: string,
  rootDir: "drawings" | "canvases",
): string {
  const filename = currentPath.split("/").filter(Boolean).at(-1) ?? currentPath;
  const cleaned = destinationFolder.trim().replace(/^\/+|\/+$/g, "");
  if (!cleaned || cleaned === rootDir) {
    return `${rootDir}/${filename}`;
  }
  const normalizedFolder = cleaned.startsWith(`${rootDir}/`)
    ? cleaned
    : `${rootDir}/${cleaned}`;
  return `${normalizedFolder}/${filename}`;
}

const DOCUMENT_ERROR_KEYS: Record<string, string> = {
  content_conflict: "contentConflict",
  invalid_content: "invalidContent",
  invalid_name: "invalidName",
  io_error: "ioError",
  path_not_found: "pathNotFound",
  permission_denied: "permissionDenied",
  not_tauri: "notTauri",
};

export function documentErrorKey(error: unknown): string {
  return DOCUMENT_ERROR_KEYS[errorCode(error)] ?? "generic";
}

function slugifyDocumentTitle(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "untitled";
}

export function documentPathForTitle(
  oldPath: string,
  title: string,
  suffix: ".excalidraw" | ".canvas.json",
): string {
  let cleanTitle = title.trim();
  if (cleanTitle.toLowerCase().endsWith(suffix)) {
    cleanTitle = cleanTitle.slice(0, -suffix.length).trim();
  }
  const folder = oldPath.split(/[\\/]/).slice(0, -1).join("/");
  const filename = `${slugifyDocumentTitle(cleanTitle)}${suffix}`;
  return folder ? `${folder}/${filename}` : filename;
}

export function hasOpenDialog(): boolean {
  return (
    typeof document !== "undefined" &&
    Boolean(document.querySelector('[role="dialog"]'))
  );
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.closest('[contenteditable="true"]')) {
    return true;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function canHandleRenameShortcut(event: KeyboardEvent): boolean {
  if (
    event.key !== "F2" ||
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  ) {
    return false;
  }
  if (hasOpenDialog()) {
    return false;
  }
  if (event.target instanceof Element && event.target.closest('[role="dialog"]')) {
    return false;
  }
  return !isEditableElement(event.target);
}

export const drawingErrorKey = documentErrorKey;
export const canvasErrorKey = documentErrorKey;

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

export function createDrawing(title: string): Promise<FileDocument> {
  return invoke<FileDocument>("create_drawing", { title });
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

export function createCanvas(title: string): Promise<FileDocument> {
  return invoke<FileDocument>("create_canvas", { title });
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
};

export const canvasesApi = {
  listCanvases,
  createCanvas,
  readCanvas,
  saveCanvas,
  deleteCanvas,
  renameCanvas,
};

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

export const drawingErrorKey = documentErrorKey;
export const canvasErrorKey = documentErrorKey;

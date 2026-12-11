import { errorCode, invoke } from "@/shared/lib/tauri";

export interface NoteSummary {
  path: string;
  title: string;
  mtime: number;
}

export interface NoteFile {
  path: string;
  title: string;
  content: string;
  hash: string;
  mtime: number;
}

export interface SaveResult {
  hash: string;
  mtime: number;
}

export interface SearchHit {
  path: string;
  title: string;
  snippet: string;
}

export interface Backlink {
  path: string;
  title: string;
  snippet: string;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface NoteOutlineItem {
  id?: string;
  text: string;
  level: number;
}

export interface NoteAnalysis {
  outline: NoteOutlineItem[];
  wordCount: number;
  drawingReferences: string[];
}

export function listNotes(): Promise<NoteSummary[]> {
  return invoke<NoteSummary[]>("list_notes");
}

export function createNote(folder: string | null, title: string): Promise<NoteFile> {
  return invoke<NoteFile>("create_note", { folder, title });
}

export function readNote(path: string): Promise<NoteFile> {
  return invoke<NoteFile>("read_note", { path });
}

export function saveNote(
  path: string,
  content: string,
  expectedHash: string | null,
): Promise<SaveResult> {
  return invoke<SaveResult>("save_note", { path, content, expectedHash });
}

export function deleteNote(path: string): Promise<void> {
  return invoke<void>("delete_note", { path });
}

export function searchNotes(query: string, limit: number): Promise<SearchHit[]> {
  return invoke<SearchHit[]>("search_notes", { query, limit });
}

export function getBacklinks(path: string): Promise<Backlink[]> {
  return invoke<Backlink[]>("get_backlinks", { path });
}

export function getTags(): Promise<TagCount[]> {
  return invoke<TagCount[]>("get_tags");
}

export function listFavorites(): Promise<string[]> {
  return invoke<string[]>("list_favorites");
}

export function toggleFavorite(path: string): Promise<boolean> {
  return invoke<boolean>("toggle_favorite", { path });
}

export function listNotesByTag(tag: string): Promise<NoteSummary[]> {
  return invoke<NoteSummary[]>("list_notes_by_tag", { tag });
}

export function createNoteFolder(folder: string | null): Promise<string> {
  return invoke<string>("create_note_folder", { folder });
}

export function renameNote(oldPath: string, newPath: string): Promise<NoteFile> {
  return invoke<NoteFile>("rename_note", { oldPath, newPath });
}

export function listFolders(): Promise<string[]> {
  return invoke<string[]>("list_note_folders");
}

export function renameFolder(
  oldFolder: string,
  newFolder: string,
): Promise<Array<[string, string]>> {
  return invoke<Array<[string, string]>>("rename_note_folder", {
    oldFolder,
    newFolder,
  });
}

export function deleteFolder(folder: string): Promise<void> {
  return invoke<void>("delete_note_folder", { folder });
}

export function analyzeNote(markdown: string): Promise<NoteAnalysis> {
  return invoke<NoteAnalysis>("analyze_note", { markdown });
}

export const notesApi = {
  listNotes,
  createNote,
  readNote,
  saveNote,
  deleteNote,
  searchNotes,
  getBacklinks,
  getTags,
  listFavorites,
  toggleFavorite,
  listNotesByTag,
  createNoteFolder,
  renameNote,
  listFolders,
  renameFolder,
  deleteFolder,
  analyzeNote,
};

const NOTE_ERROR_KEYS: Record<string, string> = {
  content_conflict: "contentConflict",
  invalid_name: "invalidName",
  io_error: "ioError",
  path_not_found: "pathNotFound",
  permission_denied: "permissionDenied",
  not_tauri: "notTauri",
};

export function noteErrorKey(error: unknown): string {
  return NOTE_ERROR_KEYS[errorCode(error)] ?? "generic";
}

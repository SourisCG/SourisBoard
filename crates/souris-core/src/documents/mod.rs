//! File-backed drawing and canvas documents.
//!
//! A [`FileDocumentService`] is scoped to a vault root and one content
//! subdirectory such as `drawings/` or `canvases/`. All public methods accept
//! vault-relative paths (or a bare file name inside the service directory).
//! Absolute paths, parent traversal, and symlinks that resolve outside the
//! vault are rejected before any read or write happens.
//!
//! Documents are JSON files. Content is validated before it is written, kept
//! byte-for-byte (including LF line endings), and persisted with the crate's
//! atomic write helper.

mod canvas;
mod drawing;
mod service;

#[cfg(test)]
mod tests;

pub use canvas::{
    parse_canvas_scene, serialize_canvas_scene, CanvasEdgeRecord, CanvasNodeData, CanvasNodeKind,
    CanvasNodeRecord, CanvasPosition, CanvasScene, CANVAS_VERSION,
};
pub use drawing::{merge_drawing_scene_extras, parse_drawing_scene, ParsedDrawingScene};
pub use service::{
    DeleteDocumentResult, DocumentError, DocumentKind, FileDocument, FileDocumentKind,
    FileDocumentService, FileSummary, SaveDocumentResult, CANVASES_DIR, CANVAS_DEFAULT_CONTENT,
    CANVAS_EXTENSION, CANVAS_FILE_EXTENSION, DOCUMENT_TRASH_DIR, DRAWINGS_DIR,
    DRAWING_DEFAULT_CONTENT, DRAWING_EXTENSION, DRAWING_FILE_EXTENSION, MAX_DOCUMENT_BYTES,
};

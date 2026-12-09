//! Core primitives shared by the SourisBoard desktop application.
//!
//! The crate deliberately keeps all persistent state in plain files so that a
//! vault can be moved, copied, backed up, or committed to Git without any
//! proprietary container format. Application state (the vault registry) lives
//! outside the vault in the platform configuration directory.

#![forbid(unsafe_code)]

pub mod documents;
pub mod fsutil;
pub mod index;
pub mod markdown;
pub mod notes;
pub mod registry;
pub mod vault;

pub use documents::{
    DeleteDocumentResult, DocumentError, DocumentKind, FileDocument, FileDocumentKind,
    FileDocumentService, FileSummary, SaveDocumentResult, CANVASES_DIR, CANVAS_DEFAULT_CONTENT,
    CANVAS_EXTENSION, CANVAS_FILE_EXTENSION, DOCUMENT_TRASH_DIR, DRAWINGS_DIR,
    DRAWING_DEFAULT_CONTENT, DRAWING_EXTENSION, DRAWING_FILE_EXTENSION, MAX_DOCUMENT_BYTES,
};
pub use fsutil::{atomic_write, ensure_dir, read_to_string, resolve_within};
pub use index::{
    index_path, Backlink, Graph, GraphEdge, GraphNode, IndexError, LinkRecord, OutgoingLink,
    SearchHit, TagCount, VaultIndex, INDEX_DIR, INDEX_SCHEMA_VERSION,
};
pub use markdown::{parse_note, serialize_note, Heading, LinkKind, NoteLink, ParsedNote};
pub use notes::{
    hash_content, hash_note_bytes, normalize_note_bytes, normalize_note_text, slugify,
    DeleteResult, NoteError, NoteFile, NoteService, NoteSummary, SaveResult, MAX_SLUG_LEN,
    NOTES_DIR, NOTE_EXTENSION, TRASH_DIR,
};
pub use registry::{
    format_rfc3339_millis, registry_path, RegistryError, VaultRecord, VaultRegistry,
    MAX_REGISTRY_BYTES, REGISTRY_FILE_NAME, REGISTRY_VERSION,
};
pub use vault::{
    default_vault_path, is_valid_vault_id, marker_path, validate_name, validate_vault_id, Vault,
    VaultError, VaultMarker, CONTENT_DIRS, FORMAT_VERSION, MARKER_DIR, MARKER_FILE, MARKER_PATH,
    MARKER_RELATIVE_PATH, MAX_NAME_LEN,
};

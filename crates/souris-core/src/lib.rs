//! Core primitives shared by the SourisBoard desktop application.
//!
//! The crate deliberately keeps all persistent state in plain files so that a
//! vault can be moved, copied, backed up, or committed to Git without any
//! proprietary container format. Application state (the vault registry) lives
//! outside the vault in the platform configuration directory.

#![forbid(unsafe_code)]

pub mod fsutil;
pub mod index;
pub mod markdown;
pub mod notes;
pub mod registry;
pub mod vault;

pub use fsutil::{atomic_write, ensure_dir, read_to_string};
pub use index::{
    index_path, Backlink, Graph, GraphEdge, GraphNode, IndexError, LinkRecord, OutgoingLink,
    SearchHit, TagCount, VaultIndex, INDEX_DIR, INDEX_SCHEMA_VERSION,
};
pub use markdown::{parse_note, serialize_note, Heading, LinkKind, NoteLink, ParsedNote};
pub use notes::{
    hash_content, slugify, DeleteResult, NoteError, NoteFile, NoteService, NoteSummary, SaveResult,
    MAX_SLUG_LEN, NOTES_DIR, NOTE_EXTENSION, TRASH_DIR,
};
pub use registry::{
    registry_path, RegistryError, VaultRecord, VaultRegistry, REGISTRY_FILE_NAME, REGISTRY_VERSION,
};
pub use vault::{
    default_vault_path, marker_path, validate_name, Vault, VaultError, VaultMarker, CONTENT_DIRS,
    FORMAT_VERSION, MARKER_DIR, MARKER_FILE, MARKER_PATH, MARKER_RELATIVE_PATH, MAX_NAME_LEN,
};

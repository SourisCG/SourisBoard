//! Core primitives shared by the SourisBoard desktop application.
//!
//! The crate deliberately keeps all persistent state in plain files so that a
//! vault can be moved, copied, backed up, or committed to Git without any
//! proprietary container format. Application state (the vault registry) lives
//! outside the vault in the platform configuration directory.

#![forbid(unsafe_code)]

pub mod assets;
pub mod documents;
pub mod fsutil;
pub mod graph;
pub mod index;
pub mod markdown;
pub mod notes;
pub mod registry;
pub mod settings;
pub mod vault;

pub use assets::{AssetData, AssetError, AssetService, ASSETS_DIR, MAX_ASSET_BYTES};
pub use documents::{
    merge_drawing_scene_extras, parse_canvas_scene, parse_drawing_scene, serialize_canvas_scene,
    CanvasEdgeRecord, CanvasNodeData, CanvasNodeKind, CanvasNodeRecord, CanvasPosition,
    CanvasScene, DeleteDocumentResult, DocumentError, DocumentKind, FileDocument, FileDocumentKind,
    FileDocumentService, FileSummary, ParsedDrawingScene, SaveDocumentResult, CANVASES_DIR,
    CANVAS_DEFAULT_CONTENT, CANVAS_EXTENSION, CANVAS_FILE_EXTENSION, CANVAS_VERSION,
    DOCUMENT_TRASH_DIR, DRAWINGS_DIR, DRAWING_DEFAULT_CONTENT, DRAWING_EXTENSION,
    DRAWING_FILE_EXTENSION, MAX_DOCUMENT_BYTES,
};
pub use fsutil::{atomic_write, ensure_dir, read_to_string, resolve_within};
pub use graph::{graph_node_radius, layout_graph, GraphLayoutOptions, GraphLayoutPoint};
pub use index::{
    index_path, Backlink, Graph, GraphEdge, GraphNode, IndexError, LinkRecord, OutgoingLink,
    SearchHit, TagCount, VaultIndex, INDEX_DIR, INDEX_SCHEMA_VERSION,
};
pub use markdown::{
    analyze_note, append_drawing_reference, display_title_from_note,
    normalize_drawing_reference_path, parse_drawing_references, parse_note, serialize_note,
    Heading, LinkKind, NoteAnalysis, NoteLink, NoteOutlineItem, ParsedNote,
};
pub use notes::{
    hash_content, hash_note_bytes, normalize_note_bytes, normalize_note_text, slugify,
    DeleteResult, NoteError, NoteFile, NoteService, NoteSummary, SaveResult, MAX_SLUG_LEN,
    NOTES_DIR, NOTE_EXTENSION, TRASH_DIR,
};
pub use registry::{
    format_rfc3339_millis, registry_path, RegistryError, VaultRecord, VaultRegistry,
    MAX_REGISTRY_BYTES, REGISTRY_FILE_NAME, REGISTRY_VERSION,
};
pub use settings::{
    load_app_settings, normalize_collab_base_url, save_app_settings, settings_path, AppSettings,
    CollabIdentity, SettingsError, MAX_COLLAB_IDENTITY_NAME_LENGTH, SETTINGS_FILE_NAME,
};
pub use vault::{
    default_vault_path, is_valid_vault_id, marker_path, validate_name, validate_vault_id, Vault,
    VaultError, VaultMarker, CONTENT_DIRS, FORMAT_VERSION, MARKER_DIR, MARKER_FILE, MARKER_PATH,
    MARKER_RELATIVE_PATH, MAX_NAME_LEN,
};

use std::io;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::markdown::LinkKind;

/// Current on-disk index schema version.
pub const INDEX_SCHEMA_VERSION: i64 = 1;
/// Directory appended to the app configuration directory for index files.
pub const INDEX_DIR: &str = "indexes";

pub(super) const SNIPPET_MARK_OPEN: char = '\u{1}';
pub(super) const SNIPPET_MARK_CLOSE: char = '\u{2}';

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS schema_version (
    version INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    hash TEXT NOT NULL,
    mtime INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    src_path TEXT NOT NULL,
    target_raw TEXT NOT NULL,
    target_path TEXT,
    kind TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS links_src_path ON links(src_path);
CREATE INDEX IF NOT EXISTS links_target_path ON links(target_path);

CREATE TABLE IF NOT EXISTS tags (
    note_path TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (note_path, tag)
);
CREATE INDEX IF NOT EXISTS tags_tag ON tags(tag);

CREATE TABLE IF NOT EXISTS aliases (
    note_path TEXT NOT NULL,
    alias TEXT NOT NULL,
    PRIMARY KEY (note_path, alias)
);
CREATE INDEX IF NOT EXISTS aliases_alias ON aliases(alias);

CREATE TABLE IF NOT EXISTS headings (
    note_path TEXT NOT NULL,
    position INTEGER NOT NULL,
    level INTEGER NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (note_path, position)
);

CREATE TABLE IF NOT EXISTS favorites (
    path TEXT NOT NULL PRIMARY KEY
);

CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    path UNINDEXED,
    title,
    body,
    content='notes',
    content_rowid='id',
    tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS notes_fts_insert AFTER INSERT ON notes BEGIN
    INSERT INTO notes_fts(rowid, path, title, body)
    VALUES (new.id, new.path, new.title, new.body);
END;

CREATE TRIGGER IF NOT EXISTS notes_fts_delete AFTER DELETE ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, path, title, body)
    VALUES ('delete', old.id, old.path, old.title, old.body);
END;

CREATE TRIGGER IF NOT EXISTS notes_fts_update AFTER UPDATE ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, path, title, body)
    VALUES ('delete', old.id, old.path, old.title, old.body);
    INSERT INTO notes_fts(rowid, path, title, body)
    VALUES (new.id, new.path, new.title, new.body);
END;
"#;

/// One full-text search result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    /// Vault-relative note path.
    pub path: String,
    /// Resolved note title.
    pub title: String,
    /// HTML-safe FTS5 snippet.
    ///
    /// All text originating in a note is HTML-escaped. The only markup added
    /// by SourisBoard is `<mark>...</mark>` around matching terms, so the
    /// snippet can be rendered as HTML without allowing note content to inject
    /// elements or event handlers.
    pub snippet: String,
}

/// An outgoing link with its resolved target, when one exists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkRecord {
    /// Target exactly as authored.
    pub target_raw: String,
    /// Resolved vault-relative note path.
    pub target_path: Option<String>,
    /// Link syntax.
    pub kind: LinkKind,
}

/// Alias for [`LinkRecord`], useful in Tauri-facing code.
pub type OutgoingLink = LinkRecord;

/// A note that links to a particular target.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Backlink {
    /// Source note path.
    pub path: String,
    /// Source note title.
    pub title: String,
    /// Target exactly as authored in the source note.
    pub target_raw: String,
    /// Link syntax.
    pub kind: LinkKind,
}

/// One tag and its number of occurrences across notes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCount {
    /// Tag text.
    pub tag: String,
    /// Number of notes carrying the tag.
    pub count: usize,
}

/// A note node in the link graph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    /// Vault-relative note path.
    pub path: String,
    /// Note title.
    pub title: String,
}

/// A directed link edge in the graph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    /// Source note path.
    pub source: String,
    /// Raw target as authored.
    pub target_raw: String,
    /// Resolved target note path, if any.
    pub target: Option<String>,
    /// Link syntax.
    pub kind: LinkKind,
}

/// Nodes and edges of the vault link graph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Graph {
    /// All indexed notes, ordered by path.
    pub nodes: Vec<GraphNode>,
    /// All links, ordered by source path and insertion order.
    pub edges: Vec<GraphEdge>,
}

/// Errors raised by index operations.
#[derive(Debug, thiserror::Error)]
pub enum IndexError {
    /// SQLite reported an error.
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    /// A filesystem operation failed.
    #[error("I/O error at {path}: {source}")]
    Io {
        /// Path involved in the failure.
        path: PathBuf,
        /// Underlying I/O error.
        #[source]
        source: io::Error,
    },
    /// The database uses a schema newer than this build supports.
    #[error("unsupported index schema version {found} (supported: {supported})")]
    UnsupportedSchema {
        /// Version found in the database.
        found: i64,
        /// Newest version supported by this build.
        supported: i64,
    },
}

impl IndexError {
    /// Stable machine-readable error code.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Sqlite(_) => "database_error",
            Self::Io { .. } => "io_error",
            Self::UnsupportedSchema { .. } => "unsupported_schema",
        }
    }
}

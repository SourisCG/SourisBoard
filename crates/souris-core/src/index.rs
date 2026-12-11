//! SQLite FTS5 index for Markdown notes.
//!
//! The index is rebuildable state and lives outside the vault. Note bodies are
//! stored in a regular `notes` table and exposed to FTS5 through an
//! external-content table, so `snippet()` can still return readable context.

use std::borrow::Borrow;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::markdown::{parse_note, LinkKind, ParsedNote};
use crate::notes::{hash_note_bytes, normalize_note_bytes, NoteSummary};

/// Current on-disk index schema version.
pub const INDEX_SCHEMA_VERSION: i64 = 1;
/// Directory appended to the app configuration directory for index files.
pub const INDEX_DIR: &str = "indexes";

const SNIPPET_MARK_OPEN: char = '\u{1}';
const SNIPPET_MARK_CLOSE: char = '\u{2}';

const SCHEMA: &str = r#"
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

/// A SQLite FTS5 index over one vault.
#[derive(Debug)]
pub struct VaultIndex {
    connection: Connection,
}

impl VaultIndex {
    /// Opens an in-memory index, suitable for tests and previews.
    pub fn open_in_memory() -> Result<Self, IndexError> {
        let connection = Connection::open_in_memory()?;
        Self::from_connection(connection)
    }

    /// Opens (and creates if needed) an index at `path`.
    pub fn open_at(path: impl AsRef<Path>) -> Result<Self, IndexError> {
        let path = path.as_ref();
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                ensure_private_index_dir(parent).map_err(|source| IndexError::Io {
                    path: parent.to_path_buf(),
                    source,
                })?;
            }
        }
        prepare_index_file(path).map_err(|source| IndexError::Io {
            path: path.to_path_buf(),
            source,
        })?;
        let connection = Connection::open(path)?;
        restrict_index_file(path).map_err(|source| IndexError::Io {
            path: path.to_path_buf(),
            source,
        })?;
        Self::from_connection(connection)
    }

    fn from_connection(connection: Connection) -> Result<Self, IndexError> {
        connection.execute_batch(
            "PRAGMA foreign_keys = ON;\nPRAGMA busy_timeout = 5000;\nPRAGMA synchronous = NORMAL;",
        )?;
        connection.execute_batch(SCHEMA)?;
        initialize_schema(&connection)?;
        Ok(Self { connection })
    }

    /// Returns the schema version stored in the database.
    pub fn schema_version(&self) -> Result<i64, IndexError> {
        let version =
            self.connection
                .query_row("SELECT version FROM schema_version LIMIT 1", [], |row| {
                    row.get(0)
                })?;
        Ok(version)
    }

    /// Rebuilds the entire index from Markdown files below `vault_root`.
    ///
    /// Returns the number of indexed notes. Hidden directories, `.trash/`, and
    /// symbolic links are skipped.
    pub fn rebuild(&mut self, vault_root: impl AsRef<Path>) -> Result<usize, IndexError> {
        let root = vault_root.as_ref();
        let mut files = Vec::new();

        let walker = WalkDir::new(root)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| {
                if entry.depth() == 0 {
                    return true;
                }
                if entry.file_type().is_dir() {
                    let name = entry.file_name().to_string_lossy();
                    return !name.starts_with('.');
                }
                true
            });

        for entry in walker {
            let entry = entry.map_err(|error| {
                let path = error
                    .path()
                    .map(Path::to_path_buf)
                    .unwrap_or_else(|| root.to_path_buf());
                IndexError::Io {
                    path,
                    source: io::Error::other(error),
                }
            })?;
            if !entry.file_type().is_file() || !has_markdown_extension(entry.path()) {
                continue;
            }

            let path = entry.path();
            let relative = relative_from_root(root, path)?;
            let bytes = fs::read(path).map_err(|source| IndexError::Io {
                path: path.to_path_buf(),
                source,
            })?;
            let content = normalize_note_bytes(&bytes);
            let stem = path
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned())
                .unwrap_or_default();
            let parsed = parse_note(&stem, &content);
            let hash = hash_note_bytes(&bytes);
            let metadata = fs::metadata(path).map_err(|source| IndexError::Io {
                path: path.to_path_buf(),
                source,
            })?;
            files.push((relative, parsed, hash, modified_millis(&metadata)));
        }

        files.sort_by(|left, right| left.0.cmp(&right.0));
        let count = files.len();

        let transaction = self.connection.transaction()?;
        transaction.execute("DELETE FROM links", [])?;
        transaction.execute("DELETE FROM tags", [])?;
        transaction.execute("DELETE FROM aliases", [])?;
        transaction.execute("DELETE FROM headings", [])?;
        transaction.execute("DELETE FROM notes", [])?;
        for (path, parsed, hash, mtime) in &files {
            upsert_note_connection(&transaction, path, parsed, hash, *mtime)?;
        }
        transaction.commit()?;

        Ok(count)
    }

    /// Inserts or replaces one note and all of its links, tags, aliases, and
    /// headings.
    ///
    /// `hash` must come from [`crate::notes::hash_note_bytes`] or
    /// [`crate::notes::hash_content`] so it matches the hash exposed by
    /// [`crate::notes::NoteService`]. When raw file bytes are available, prefer
    /// [`VaultIndex::upsert_note_bytes`], which computes the canonical hash
    /// itself.
    pub fn upsert_note(
        &mut self,
        relative_path: &str,
        parsed: impl Borrow<ParsedNote>,
        hash: &str,
        mtime: i64,
    ) -> Result<(), IndexError> {
        let transaction = self.connection.transaction()?;
        upsert_note_connection(&transaction, relative_path, parsed.borrow(), hash, mtime)?;
        transaction.commit()?;
        Ok(())
    }

    /// Parses and indexes a note directly from its raw file bytes.
    ///
    /// The bytes are decoded lossily, stripped of a UTF-8 BOM, normalized to LF
    /// line endings, and hashed with the same canonical function used by
    /// [`crate::notes::NoteService`].
    pub fn upsert_note_bytes(
        &mut self,
        relative_path: &str,
        bytes: &[u8],
        mtime: i64,
    ) -> Result<(), IndexError> {
        let content = normalize_note_bytes(bytes);
        let stem = Path::new(relative_path)
            .file_stem()
            .map(|stem| stem.to_string_lossy().into_owned())
            .unwrap_or_else(|| relative_path.to_owned());
        let parsed = parse_note(&stem, &content);
        let hash = hash_note_bytes(bytes);
        self.upsert_note(relative_path, &parsed, &hash, mtime)
    }

    /// Removes a note and all of its outgoing metadata.
    ///
    /// Links from other notes that pointed at this note become unresolved.
    /// Returns whether the note existed.
    pub fn remove_note(&mut self, relative_path: &str) -> Result<bool, IndexError> {
        let path = normalize_index_path(relative_path);
        let transaction = self.connection.transaction()?;
        let existed = transaction
            .query_row("SELECT 1 FROM notes WHERE path = ?1", [&path], |_| Ok(()))
            .optional()?
            .is_some();

        transaction.execute(
            "UPDATE links SET target_path = NULL WHERE target_path = ?1",
            [&path],
        )?;
        transaction.execute("DELETE FROM links WHERE src_path = ?1", [&path])?;
        transaction.execute("DELETE FROM tags WHERE note_path = ?1", [&path])?;
        transaction.execute("DELETE FROM aliases WHERE note_path = ?1", [&path])?;
        transaction.execute("DELETE FROM headings WHERE note_path = ?1", [&path])?;
        transaction.execute("DELETE FROM notes WHERE path = ?1", [&path])?;
        transaction.commit()?;

        Ok(existed)
    }

    /// Toggles a vault-relative path in the per-vault favorites table.
    ///
    /// Returns `true` when the path is now favorited and `false` when it was
    /// removed. Favorites live in the index SQLite file outside the vault and
    /// are never cleared by [`VaultIndex::rebuild`].
    pub fn toggle_favorite(&mut self, relative_path: &str) -> Result<bool, IndexError> {
        let path = normalize_index_path(relative_path);
        let transaction = self.connection.transaction()?;
        let exists = transaction
            .query_row("SELECT 1 FROM favorites WHERE path = ?1", [&path], |_| {
                Ok(())
            })
            .optional()?
            .is_some();

        if exists {
            transaction.execute("DELETE FROM favorites WHERE path = ?1", [&path])?;
            transaction.commit()?;
            Ok(false)
        } else {
            transaction.execute("INSERT OR IGNORE INTO favorites(path) VALUES (?1)", [&path])?;
            transaction.commit()?;
            Ok(true)
        }
    }

    /// Returns favorited vault-relative paths in deterministic sorted order.
    pub fn list_favorites(&self) -> Result<Vec<String>, IndexError> {
        let mut statement = self
            .connection
            .prepare("SELECT path FROM favorites ORDER BY path")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;

        let mut favorites = Vec::new();
        for row in rows {
            favorites.push(row?);
        }
        Ok(favorites)
    }

    /// Returns notes carrying `tag`, matched case-insensitively by body
    /// `#tag` or frontmatter `tags:` entries, ordered by path.
    pub fn list_notes_by_tag(&self, tag: &str) -> Result<Vec<NoteSummary>, IndexError> {
        let tag = tag.trim().trim_start_matches('#').to_lowercase();
        if tag.is_empty() {
            return Ok(Vec::new());
        }

        let mut statement = self.connection.prepare(
            "SELECT notes.path, notes.title, notes.hash, notes.mtime \
             FROM tags \
             JOIN notes ON notes.path = tags.note_path \
             WHERE lower(tags.tag) = ?1 \
             ORDER BY notes.path",
        )?;
        let rows = statement.query_map([&tag], |row| {
            Ok(NoteSummary {
                path: row.get(0)?,
                title: row.get(1)?,
                hash: row.get(2)?,
                mtime: row.get(3)?,
            })
        })?;

        let mut notes = Vec::new();
        for row in rows {
            notes.push(row?);
        }
        Ok(notes)
    }

    /// Re-points an already indexed note from `old_path` to `new_path`.
    ///
    /// Tags, aliases, headings, links, and favorite state move with the note,
    /// FTS5 rows are refreshed, and link resolution is recomputed.
    pub fn rename_note(
        &mut self,
        old_path: &str,
        new_path: &str,
        parsed: impl Borrow<ParsedNote>,
        hash: &str,
        mtime: i64,
    ) -> Result<(), IndexError> {
        let old = normalize_index_path(old_path);
        let new = normalize_index_path(new_path);
        let parsed = parsed.borrow();
        let transaction = self.connection.transaction()?;

        transaction.execute(
            "UPDATE links SET target_path = NULL WHERE target_path = ?1",
            [&old],
        )?;
        transaction.execute("DELETE FROM links WHERE src_path = ?1", [&old])?;
        transaction.execute("DELETE FROM tags WHERE note_path = ?1", [&old])?;
        transaction.execute("DELETE FROM aliases WHERE note_path = ?1", [&old])?;
        transaction.execute("DELETE FROM headings WHERE note_path = ?1", [&old])?;
        transaction.execute("DELETE FROM notes WHERE path = ?1", [&old])?;

        // Move favorite state when present. `OR IGNORE` keeps the target row
        // when both paths were favorited; the old row is dropped below.
        transaction.execute(
            "UPDATE OR IGNORE favorites SET path = ?1 WHERE path = ?2",
            params![&new, &old],
        )?;
        if old != new {
            transaction.execute("DELETE FROM favorites WHERE path = ?1", [&old])?;
        }

        upsert_note_connection(&transaction, &new, parsed, hash, mtime)?;
        transaction.commit()?;
        Ok(())
    }

    /// Re-points every note, link, tag, heading, alias, and favorite below
    /// `old_folder` to the matching path below `new_folder`.
    pub fn rename_folder_prefix(
        &mut self,
        old_folder: &str,
        new_folder: &str,
    ) -> Result<(), IndexError> {
        let old = normalize_index_path(old_folder)
            .trim_matches('/')
            .to_owned();
        let new = normalize_index_path(new_folder)
            .trim_matches('/')
            .to_owned();
        if old.is_empty() || old == new {
            return Ok(());
        }

        let old_prefix = format!("{old}/");
        let pattern = format!("{}%", escape_like(&old_prefix));
        let transaction = self.connection.transaction()?;

        let mut moved_paths = Vec::new();
        {
            let mut statement = transaction.prepare(
                "SELECT path FROM notes WHERE path = ?1 OR path LIKE ?2 ESCAPE '\\' ORDER BY path",
            )?;
            let rows =
                statement.query_map(params![&old, &pattern], |row| row.get::<_, String>(0))?;
            for row in rows {
                moved_paths.push(row?);
            }
        }

        for old_path in &moved_paths {
            let new_path = rebase_index_path(old_path, &old, &new);
            transaction.execute(
                "UPDATE notes SET path = ?2 WHERE path = ?1",
                params![old_path, &new_path],
            )?;
            transaction.execute(
                "UPDATE tags SET note_path = ?2 WHERE note_path = ?1",
                params![old_path, &new_path],
            )?;
            transaction.execute(
                "UPDATE aliases SET note_path = ?2 WHERE note_path = ?1",
                params![old_path, &new_path],
            )?;
            transaction.execute(
                "UPDATE headings SET note_path = ?2 WHERE note_path = ?1",
                params![old_path, &new_path],
            )?;
            transaction.execute(
                "UPDATE links SET src_path = ?2 WHERE src_path = ?1",
                params![old_path, &new_path],
            )?;
            transaction.execute(
                "UPDATE links SET target_path = ?2 WHERE target_path = ?1",
                params![old_path, &new_path],
            )?;
            transaction.execute(
                "UPDATE OR IGNORE favorites SET path = ?2 WHERE path = ?1",
                params![old_path, &new_path],
            )?;
            transaction.execute("DELETE FROM favorites WHERE path = ?1", params![old_path])?;
        }

        let mut raw_updates = Vec::new();
        {
            let mut statement = transaction.prepare("SELECT id, target_raw FROM links")?;
            let rows = statement.query_map([], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })?;
            for row in rows {
                let (id, raw) = row?;
                if let Some(updated) = rebase_link_target_raw(&raw, &old, &new) {
                    raw_updates.push((id, updated));
                }
            }
        }
        for (id, raw) in raw_updates {
            transaction.execute(
                "UPDATE links SET target_raw = ?2 WHERE id = ?1",
                params![id, &raw],
            )?;
        }

        refresh_resolved_links(&transaction)?;
        transaction.commit()?;
        Ok(())
    }

    /// Incrementally indexes or removes one note for the file watcher.
    ///
    /// Returns `true` when the note is indexed afterwards and `false` when it
    /// was removed or does not exist.
    pub fn sync_note_path(
        &mut self,
        vault_root: impl AsRef<Path>,
        relative_path: &str,
    ) -> Result<bool, IndexError> {
        let root = vault_root.as_ref();
        let relative = normalize_index_path(relative_path);
        if relative.is_empty() {
            return Ok(false);
        }

        let path = match crate::fsutil::resolve_within(root, &relative) {
            Ok(path) => path,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                self.remove_note(&relative)?;
                return Ok(false);
            }
            Err(source) => {
                return Err(IndexError::Io {
                    path: root.to_path_buf(),
                    source,
                });
            }
        };

        let metadata = match fs::metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                self.remove_note(&relative)?;
                return Ok(false);
            }
            Err(source) => {
                return Err(IndexError::Io { path, source });
            }
        };

        if !metadata.is_file() || !has_markdown_extension(&path) {
            self.remove_note(&relative)?;
            return Ok(false);
        }

        let bytes = fs::read(&path).map_err(|source| IndexError::Io {
            path: path.clone(),
            source,
        })?;
        let content = normalize_note_bytes(&bytes);
        let stem = path
            .file_stem()
            .map(|stem| stem.to_string_lossy().into_owned())
            .unwrap_or_default();
        let parsed = parse_note(&stem, &content);
        let hash = hash_note_bytes(&bytes);
        self.upsert_note(&relative, &parsed, &hash, modified_millis(&metadata))?;
        Ok(true)
    }

    /// Runs a full-text search with FTS5 ranking.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, IndexError> {
        if limit == 0 {
            return Ok(Vec::new());
        }
        let Some(query) = fts_query(query) else {
            return Ok(Vec::new());
        };

        let sql = format!(
            "SELECT notes.path, notes.title, \
                    snippet(notes_fts, 2, '{SNIPPET_MARK_OPEN}', '{SNIPPET_MARK_CLOSE}', '…', 32) \
             FROM notes_fts \
             JOIN notes ON notes.id = notes_fts.rowid \
             WHERE notes_fts MATCH ?1 \
             ORDER BY bm25(notes_fts), notes.path \
             LIMIT ?2"
        );
        let mut statement = self.connection.prepare(&sql)?;
        let rows = statement.query_map(params![query, limit as i64], |row| {
            let raw_snippet: String = row.get(2)?;
            Ok(SearchHit {
                path: row.get(0)?,
                title: row.get(1)?,
                snippet: sanitize_snippet(&raw_snippet),
            })
        })?;

        let mut hits = Vec::new();
        for row in rows {
            hits.push(row?);
        }
        Ok(hits)
    }

    /// Returns notes that link to `target_path`.
    pub fn backlinks(&self, target_path: &str) -> Result<Vec<Backlink>, IndexError> {
        let target = normalize_index_path(target_path);
        let mut statement = self.connection.prepare(
            "SELECT links.src_path, notes.title, links.target_raw, links.kind \
             FROM links \
             JOIN notes ON notes.path = links.src_path \
             WHERE links.target_path = ?1 \
             ORDER BY links.src_path, links.id",
        )?;
        let rows = statement.query_map([&target], |row| {
            let kind: String = row.get(3)?;
            Ok(Backlink {
                path: row.get(0)?,
                title: row.get(1)?,
                target_raw: row.get(2)?,
                kind: kind.parse().unwrap_or(LinkKind::Markdown),
            })
        })?;

        let mut links = Vec::new();
        for row in rows {
            links.push(row?);
        }
        Ok(links)
    }

    /// Returns all outgoing links from one note.
    pub fn outgoing_links(&self, src_path: &str) -> Result<Vec<LinkRecord>, IndexError> {
        let src = normalize_index_path(src_path);
        let mut statement = self.connection.prepare(
            "SELECT target_raw, target_path, kind FROM links \
             WHERE src_path = ?1 ORDER BY id",
        )?;
        let rows = statement.query_map([&src], |row| {
            let kind: String = row.get(2)?;
            Ok(LinkRecord {
                target_raw: row.get(0)?,
                target_path: row.get(1)?,
                kind: kind.parse().unwrap_or(LinkKind::Markdown),
            })
        })?;

        let mut links = Vec::new();
        for row in rows {
            links.push(row?);
        }
        Ok(links)
    }

    /// Returns tag counts, most-used first and then alphabetically.
    pub fn tags(&self) -> Result<Vec<TagCount>, IndexError> {
        let mut statement = self.connection.prepare(
            "SELECT tag, COUNT(*) FROM tags \
             GROUP BY tag \
             ORDER BY COUNT(*) DESC, tag COLLATE NOCASE ASC",
        )?;
        let rows = statement.query_map([], |row| {
            let count: i64 = row.get(1)?;
            Ok(TagCount {
                tag: row.get(0)?,
                count: count.max(0) as usize,
            })
        })?;

        let mut tags = Vec::new();
        for row in rows {
            tags.push(row?);
        }
        Ok(tags)
    }

    /// Resolves a link target to a note path using path, title, alias, then
    /// file-stem matching. Matching is case-insensitive as a fallback.
    pub fn resolve_link(
        &self,
        target: &str,
        from_path: &str,
    ) -> Result<Option<String>, IndexError> {
        Ok(resolve_link_connection(
            &self.connection,
            target,
            from_path,
        )?)
    }

    /// Returns every node and edge in the link graph.
    pub fn graph(&self) -> Result<Graph, IndexError> {
        let mut node_statement = self
            .connection
            .prepare("SELECT path, title FROM notes ORDER BY path")?;
        let node_rows = node_statement.query_map([], |row| {
            Ok(GraphNode {
                path: row.get(0)?,
                title: row.get(1)?,
            })
        })?;
        let mut nodes = Vec::new();
        for row in node_rows {
            nodes.push(row?);
        }

        let mut edge_statement = self.connection.prepare(
            "SELECT src_path, target_raw, target_path, kind FROM links \
             ORDER BY src_path, id",
        )?;
        let edge_rows = edge_statement.query_map([], |row| {
            let kind: String = row.get(3)?;
            Ok(GraphEdge {
                source: row.get(0)?,
                target_raw: row.get(1)?,
                target: row.get(2)?,
                kind: kind.parse().unwrap_or(LinkKind::Markdown),
            })
        })?;
        let mut edges = Vec::new();
        for row in edge_rows {
            edges.push(row?);
        }

        Ok(Graph { nodes, edges })
    }

    /// Exposes the underlying connection for advanced callers.
    ///
    /// The index schema is an implementation detail; prefer the high-level
    /// methods above.
    pub fn connection(&self) -> &Connection {
        &self.connection
    }
}

/// Returns the index path for a vault inside the app configuration directory.
///
/// Vault ids are hashed before being used as a filename. The id is never
/// interpolated raw, so path separators, `..`, absolute paths, and NUL bytes in
/// a corrupt registry cannot escape the configuration directory.
pub fn index_path(config_dir: impl AsRef<Path>, vault_id: &str) -> PathBuf {
    let config_dir = config_dir.as_ref();
    let digest = blake3::hash(vault_id.as_bytes()).to_hex();
    let path = config_dir.join(INDEX_DIR).join(format!("{digest}.sqlite3"));
    debug_assert!(path.starts_with(config_dir));
    path
}

fn ensure_private_index_dir(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;

        let mut builder = fs::DirBuilder::new();
        builder.recursive(true).mode(0o700).create(path)
    }
    #[cfg(not(unix))]
    {
        fs::create_dir_all(path)
    }
}

fn prepare_index_file(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "index path is a symlink",
        )),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;

                fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .mode(0o600)
                    .open(path)?;
            }
            Ok(())
        }
        Err(error) => Err(error),
    }
}

fn restrict_index_file(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        Ok(())
    }
}

fn initialize_schema(connection: &Connection) -> Result<(), IndexError> {
    let version: Option<i64> = connection
        .query_row("SELECT version FROM schema_version LIMIT 1", [], |row| {
            row.get(0)
        })
        .optional()?;

    match version {
        None => {
            connection.execute(
                "INSERT INTO schema_version(version) VALUES (?1)",
                [INDEX_SCHEMA_VERSION],
            )?;
        }
        Some(found) if found == INDEX_SCHEMA_VERSION => {}
        Some(found) if found < INDEX_SCHEMA_VERSION => {
            migrate(connection, found)?;
        }
        Some(found) => {
            return Err(IndexError::UnsupportedSchema {
                found,
                supported: INDEX_SCHEMA_VERSION,
            });
        }
    }
    Ok(())
}

fn migrate(connection: &Connection, from: i64) -> Result<(), IndexError> {
    // Version 0 represents a database created before the version row existed.
    // The base schema above is already idempotent, so only the marker needs to
    // advance. Future versions should add their incremental statements here.
    if from < 1 {
        connection.execute(
            "UPDATE schema_version SET version = ?1",
            [INDEX_SCHEMA_VERSION],
        )?;
    }
    Ok(())
}

fn upsert_note_connection(
    connection: &Connection,
    relative_path: &str,
    parsed: &ParsedNote,
    hash: &str,
    mtime: i64,
) -> Result<(), IndexError> {
    let path = normalize_index_path(relative_path);

    connection.execute("DELETE FROM links WHERE src_path = ?1", [&path])?;
    connection.execute("DELETE FROM tags WHERE note_path = ?1", [&path])?;
    connection.execute("DELETE FROM aliases WHERE note_path = ?1", [&path])?;
    connection.execute("DELETE FROM headings WHERE note_path = ?1", [&path])?;

    let existing: Option<i64> = connection
        .query_row("SELECT id FROM notes WHERE path = ?1", [&path], |row| {
            row.get(0)
        })
        .optional()?;

    if existing.is_some() {
        connection.execute(
            "UPDATE notes SET title = ?2, body = ?3, hash = ?4, mtime = ?5 \
             WHERE path = ?1",
            params![path, parsed.title, parsed.body, hash, mtime],
        )?;
    } else {
        connection.execute(
            "INSERT INTO notes(path, title, body, hash, mtime) \
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![path, parsed.title, parsed.body, hash, mtime],
        )?;
    }

    for link in &parsed.links {
        let resolved = resolve_link_connection(connection, &link.target, &path)?;
        connection.execute(
            "INSERT INTO links(src_path, target_raw, target_path, kind) \
             VALUES (?1, ?2, ?3, ?4)",
            params![path, link.target, resolved, link.kind.as_str()],
        )?;
    }

    for tag in &parsed.tags {
        connection.execute(
            "INSERT OR IGNORE INTO tags(note_path, tag) VALUES (?1, ?2)",
            params![path, tag],
        )?;
    }

    for alias in &parsed.aliases {
        connection.execute(
            "INSERT OR IGNORE INTO aliases(note_path, alias) VALUES (?1, ?2)",
            params![path, alias],
        )?;
    }

    for (position, heading) in parsed.headings.iter().enumerate() {
        connection.execute(
            "INSERT INTO headings(note_path, position, level, text) \
             VALUES (?1, ?2, ?3, ?4)",
            params![path, position as i64, heading.level, heading.text],
        )?;
    }

    refresh_resolved_links(connection)?;

    Ok(())
}

/// Re-resolves every link after a note changes.
///
/// Links are commonly written before their target exists. Re-resolving the
/// whole set keeps title and alias resolution correct when notes are added,
/// renamed, or rebuilt in an arbitrary order.
fn refresh_resolved_links(connection: &Connection) -> Result<(), IndexError> {
    let mut links = Vec::new();
    {
        let mut statement =
            connection.prepare("SELECT id, src_path, target_raw FROM links ORDER BY id")?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;
        for row in rows {
            links.push(row?);
        }
    }

    for (id, source, target) in links {
        let resolved = resolve_link_connection(connection, &target, &source)?;
        connection.execute(
            "UPDATE links SET target_path = ?1 WHERE id = ?2",
            params![resolved, id],
        )?;
    }
    Ok(())
}

fn resolve_link_connection(
    connection: &Connection,
    target: &str,
    from_path: &str,
) -> rusqlite::Result<Option<String>> {
    let Some(cleaned) = clean_link_target(target) else {
        return Ok(None);
    };

    let mut notes = Vec::new();
    {
        let mut statement = connection.prepare("SELECT path, title FROM notes ORDER BY path")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            notes.push(row?);
        }
    }
    if notes.is_empty() {
        return Ok(None);
    }

    let target_lower = cleaned.to_lowercase();
    let target_stem_lower = strip_markdown_extension(&cleaned).to_lowercase();
    let mut candidates = Vec::new();
    let target_path = cleaned
        .trim_start_matches('/')
        .trim_start_matches("./")
        .replace('\\', "/");
    let filename = if target_path.to_lowercase().ends_with(".md") {
        target_path.clone()
    } else {
        format!("{target_path}.md")
    };

    if let Some(joined) = join_relative_path(&parent_directory(from_path), &filename) {
        candidates.push(joined);
    }
    candidates.push(filename);
    candidates.push(target_path);

    let lower_candidates: Vec<String> = candidates
        .iter()
        .map(|candidate| candidate.to_lowercase())
        .collect();
    for (path, _title) in &notes {
        let path_lower = path.to_lowercase();
        if lower_candidates
            .iter()
            .any(|candidate| candidate == &path_lower)
        {
            return Ok(Some(path.clone()));
        }
    }

    for (path, title) in &notes {
        let title_lower = title.to_lowercase();
        if title_lower == target_lower || title_lower == target_stem_lower {
            return Ok(Some(path.clone()));
        }
    }

    {
        let mut statement =
            connection.prepare("SELECT note_path, alias FROM aliases ORDER BY note_path, alias")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (path, alias) = row?;
            let alias_lower = alias.to_lowercase();
            if alias_lower == target_lower || alias_lower == target_stem_lower {
                return Ok(Some(path));
            }
        }
    }

    let target_stem = strip_markdown_extension(&cleaned).to_lowercase();
    for (path, _title) in &notes {
        if file_stem(path).to_lowercase() == target_stem {
            return Ok(Some(path.clone()));
        }
    }

    Ok(None)
}

fn clean_link_target(target: &str) -> Option<String> {
    let mut target = target.trim();
    if target.is_empty() {
        return None;
    }
    if target.starts_with('<') && target.ends_with('>') {
        target = &target[1..target.len() - 1];
    }
    let lower = target.to_ascii_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:")
        || lower.starts_with("data:")
    {
        return None;
    }
    let target = target.split('#').next().unwrap_or(target).trim();
    if target.is_empty() {
        None
    } else {
        Some(target.to_owned())
    }
}

fn parent_directory(path: &str) -> String {
    let normalized = path.replace('\\', "/");
    match normalized.rfind('/') {
        Some(index) => normalized[..index].to_owned(),
        None => String::new(),
    }
}

fn join_relative_path(base: &str, target: &str) -> Option<String> {
    let mut parts: Vec<&str> = base.split('/').filter(|part| !part.is_empty()).collect();
    for component in target.split('/') {
        match component {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            component => parts.push(component),
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn strip_markdown_extension(path: &str) -> &str {
    if path.to_ascii_lowercase().ends_with(".md") {
        &path[..path.len() - 3]
    } else {
        path
    }
}

fn file_stem(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_owned())
}

fn sanitize_snippet(raw: &str) -> String {
    let mut output = String::with_capacity(raw.len());
    for (index, segment) in raw
        .split([SNIPPET_MARK_OPEN, SNIPPET_MARK_CLOSE])
        .enumerate()
    {
        let escaped = escape_html(segment);
        if index % 2 == 1 {
            output.push_str("<mark>");
            output.push_str(&escaped);
            output.push_str("</mark>");
        } else {
            output.push_str(&escaped);
        }
    }
    output
}

fn escape_html(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '"' => output.push_str("&quot;"),
            '\'' => output.push_str("&#39;"),
            _ => output.push(ch),
        }
    }
    output
}

fn fts_query(input: &str) -> Option<String> {
    let mut terms = Vec::new();
    for token in input.split_whitespace() {
        let token: String = token
            .chars()
            .filter(|ch| !ch.is_control())
            .collect::<String>()
            .trim_matches(|ch: char| ch.is_ascii_punctuation() && ch != '*')
            .to_owned();
        if token.is_empty() {
            continue;
        }
        let escaped = token.replace('"', "\"\"");
        terms.push(format!("\"{escaped}\""));
    }
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

fn escape_like(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    for ch in value.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            output.push('\\');
        }
        output.push(ch);
    }
    output
}

fn rebase_index_path(path: &str, old: &str, new: &str) -> String {
    let suffix = path.strip_prefix(old).unwrap_or(path);
    let suffix = suffix.strip_prefix('/').unwrap_or(suffix);
    if suffix.is_empty() {
        new.to_owned()
    } else {
        format!("{new}/{suffix}")
    }
}

fn rebase_link_target_raw(raw: &str, old: &str, new: &str) -> Option<String> {
    let (path_part, anchor) = match raw.split_once('#') {
        Some((path, anchor)) => (path, Some(anchor)),
        None => (raw, None),
    };

    let mut normalized = path_part.trim().replace('\\', "/");
    while let Some(rest) = normalized.strip_prefix("./") {
        normalized = rest.to_owned();
    }
    let normalized = normalized.trim_start_matches('/');

    let prefix = format!("{old}/");
    let suffix = if normalized == old {
        ""
    } else {
        normalized.strip_prefix(&prefix)?
    };

    let mut updated = if suffix.is_empty() {
        new.to_owned()
    } else {
        format!("{new}/{suffix}")
    };
    if let Some(anchor) = anchor {
        updated.push('#');
        updated.push_str(anchor);
    }
    Some(updated)
}

fn normalize_index_path(path: &str) -> String {
    let mut normalized = path.trim().replace('\\', "/");
    while let Some(rest) = normalized.strip_prefix("./") {
        normalized = rest.to_owned();
    }
    normalized.trim_start_matches('/').to_owned()
}

fn has_markdown_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.eq_ignore_ascii_case("md"))
        .unwrap_or(false)
}

fn relative_from_root(root: &Path, path: &Path) -> Result<String, IndexError> {
    let relative = path.strip_prefix(root).map_err(|_| IndexError::Io {
        path: path.to_path_buf(),
        source: io::Error::new(
            io::ErrorKind::InvalidInput,
            "path is outside the vault root",
        ),
    })?;
    Ok(relative
        .components()
        .map(|component| component.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/"))
}

fn modified_millis(metadata: &fs::Metadata) -> i64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use proptest::prelude::*;
    use tempfile::tempdir;

    use super::*;
    use crate::markdown::parse_note;

    fn note(stem: &str, content: &str) -> ParsedNote {
        parse_note(stem, content)
    }

    fn upsert(index: &mut VaultIndex, path: &str, content: &str) {
        let parsed = note(
            Path::new(path)
                .file_stem()
                .and_then(|stem| stem.to_str())
                .unwrap_or(path),
            content,
        );
        index
            .upsert_note(path, &parsed, &format!("hash-{path}"), 1_000)
            .unwrap();
    }

    #[test]
    fn open_in_memory_creates_the_schema() {
        let index = VaultIndex::open_in_memory().unwrap();
        assert_eq!(index.schema_version().unwrap(), INDEX_SCHEMA_VERSION);
    }

    #[test]
    fn opening_an_existing_database_is_idempotent() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("nested/index.sqlite3");

        {
            let mut index = VaultIndex::open_at(&path).unwrap();
            upsert(&mut index, "notes/a.md", "# Alpha\n");
        }
        let index = VaultIndex::open_at(&path).unwrap();

        assert_eq!(index.schema_version().unwrap(), INDEX_SCHEMA_VERSION);
        assert_eq!(index.search("alpha", 10).unwrap().len(), 1);
    }

    #[test]
    fn schema_version_is_a_single_row() {
        let index = VaultIndex::open_in_memory().unwrap();
        let rows: i64 = index
            .connection()
            .query_row("SELECT COUNT(*) FROM schema_version", [], |row| row.get(0))
            .unwrap();

        assert_eq!(rows, 1);
    }

    #[test]
    fn newer_schema_versions_are_rejected() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("index.sqlite3");
        {
            let index = VaultIndex::open_at(&path).unwrap();
            index
                .connection()
                .execute("UPDATE schema_version SET version = 99", [])
                .unwrap();
        }

        let error = VaultIndex::open_at(&path).unwrap_err();

        assert_eq!(error.code(), "unsupported_schema");
    }

    #[test]
    fn rebuild_indexes_markdown_files_only() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("notes")).unwrap();
        fs::write(dir.path().join("notes/alpha.md"), "# Alpha\n\nBody\n").unwrap();
        fs::write(dir.path().join("notes/beta.md"), "# Beta\n\nBody\n").unwrap();
        fs::write(dir.path().join("notes/ignored.txt"), "not markdown").unwrap();

        let mut index = VaultIndex::open_in_memory().unwrap();
        let count = index.rebuild(dir.path()).unwrap();

        assert_eq!(count, 2);
        assert_eq!(index.search("body", 10).unwrap().len(), 2);
        let graph = index.graph().unwrap();
        assert_eq!(graph.nodes.len(), 2);
        assert_eq!(graph.nodes[0].path, "notes/alpha.md");
    }

    #[test]
    fn rebuild_skips_trash_hidden_directories_and_symlinks() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("notes")).unwrap();
        fs::create_dir_all(dir.path().join(".trash/old")).unwrap();
        fs::create_dir_all(dir.path().join(".hidden")).unwrap();
        fs::write(dir.path().join("notes/kept.md"), "# Kept\n").unwrap();
        fs::write(dir.path().join(".trash/old/gone.md"), "# Gone\n").unwrap();
        fs::write(dir.path().join(".hidden/hidden.md"), "# Hidden\n").unwrap();

        let mut index = VaultIndex::open_in_memory().unwrap();
        let count = index.rebuild(dir.path()).unwrap();

        assert_eq!(count, 1);
        assert_eq!(index.search("kept", 10).unwrap()[0].path, "notes/kept.md");
        assert!(index.search("gone", 10).unwrap().is_empty());
        assert!(index.search("hidden", 10).unwrap().is_empty());
    }

    #[test]
    fn rebuild_replaces_removed_notes() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("notes")).unwrap();
        fs::write(dir.path().join("notes/one.md"), "# One\n").unwrap();
        fs::write(dir.path().join("notes/two.md"), "# Two\n").unwrap();
        let mut index = VaultIndex::open_in_memory().unwrap();
        index.rebuild(dir.path()).unwrap();

        fs::remove_file(dir.path().join("notes/one.md")).unwrap();
        let count = index.rebuild(dir.path()).unwrap();

        assert_eq!(count, 1);
        assert!(index.search("one", 10).unwrap().is_empty());
        assert_eq!(index.graph().unwrap().nodes.len(), 1);
    }

    #[test]
    fn incremental_upsert_updates_search_content() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# Alpha\n\nold words\n");
        assert_eq!(index.search("old", 10).unwrap().len(), 1);

        upsert(&mut index, "notes/a.md", "# Alpha\n\nnew words\n");

        assert!(index.search("old", 10).unwrap().is_empty());
        assert_eq!(index.search("new", 10).unwrap().len(), 1);
        assert_eq!(index.graph().unwrap().nodes.len(), 1);
    }

    #[test]
    fn remove_note_removes_search_and_metadata() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# Alpha\n\n[[notes/b.md]] #tag\n");
        upsert(&mut index, "notes/b.md", "# Beta\n");
        assert_eq!(index.tags().unwrap()[0].tag, "tag");

        let removed = index.remove_note("notes/a.md").unwrap();

        assert!(removed);
        assert!(index.search("alpha", 10).unwrap().is_empty());
        assert!(index.outgoing_links("notes/a.md").unwrap().is_empty());
        assert!(index.tags().unwrap().is_empty());
        assert!(!index.remove_note("notes/a.md").unwrap());
    }

    #[test]
    fn removing_a_target_marks_incoming_links_unresolved() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "[[Beta]]\n");
        upsert(&mut index, "notes/b.md", "# Beta\n");
        assert_eq!(
            index.outgoing_links("notes/a.md").unwrap()[0].target_path,
            Some("notes/b.md".to_owned())
        );

        index.remove_note("notes/b.md").unwrap();

        let links = index.outgoing_links("notes/a.md").unwrap();
        assert_eq!(links[0].target_path, None);
        assert!(index.backlinks("notes/b.md").unwrap().is_empty());
    }

    #[test]
    fn search_is_case_insensitive() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# Alpha\n\nRust and SQLite\n");

        let lower = index.search("rust", 10).unwrap();
        let upper = index.search("RUST", 10).unwrap();

        assert_eq!(lower.len(), 1);
        assert_eq!(upper.len(), 1);
        assert_eq!(lower[0].path, "notes/a.md");
    }

    #[test]
    fn search_is_accent_insensitive() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# Café\n\nUne naïve élève\n");

        assert_eq!(index.search("cafe", 10).unwrap().len(), 1);
        assert_eq!(index.search("NAIVE", 10).unwrap().len(), 1);
        assert_eq!(index.search("élève", 10).unwrap().len(), 1);
    }

    #[test]
    fn search_returns_marked_snippets() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# Alpha\n\nThe needle is here.\n");

        let hits = index.search("needle", 10).unwrap();

        assert_eq!(hits.len(), 1);
        assert!(hits[0].snippet.contains("<mark>needle</mark>"));
    }

    #[test]
    fn search_snippets_escape_note_html() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(
            &mut index,
            "notes/a.md",
            "# Alpha\n\n<img src=x onerror=\"alert(1)\"> needle here\n",
        );

        let hits = index.search("needle", 10).unwrap();

        assert_eq!(hits.len(), 1);
        assert!(hits[0].snippet.contains("<mark>needle</mark>"));
        assert!(!hits[0].snippet.contains("<img"));
        assert!(hits[0].snippet.contains("&lt;img"));
        assert!(!hits[0].snippet.contains("onerror=\"alert(1)\">"));
    }

    #[test]
    fn search_snippets_escape_literal_mark_tags_from_notes() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(
            &mut index,
            "notes/a.md",
            "# Alpha\n\nneedle <mark>not ours</mark> <script>alert(1)</script>\n",
        );

        let hits = index.search("needle", 10).unwrap();

        assert_eq!(hits.len(), 1);
        assert!(hits[0].snippet.contains("<mark>needle</mark>"));
        assert!(hits[0]
            .snippet
            .contains("&lt;mark&gt;not ours&lt;/mark&gt;"));
        assert!(hits[0].snippet.contains("&lt;script&gt;"));
        assert!(!hits[0].snippet.contains("<script>"));
    }

    #[test]
    fn search_respects_limit_and_empty_queries() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# A\n\nterm\n");
        upsert(&mut index, "notes/b.md", "# B\n\nterm\n");
        upsert(&mut index, "notes/c.md", "# C\n\nterm\n");

        assert_eq!(index.search("term", 2).unwrap().len(), 2);
        assert_eq!(index.search("term", 0).unwrap().len(), 0);
        assert!(index.search("   ", 10).unwrap().is_empty());
    }

    #[test]
    fn search_survives_fts_operator_characters() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# A\n\nhello world\n");

        for query in ["\"", "AND", "hello OR", "(", "*", "-"] {
            index.search(query, 10).unwrap();
        }
    }

    #[test]
    fn backlinks_are_resolved_by_title() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(
            &mut index,
            "notes/a.md",
            "# A\n\nSee [[Beta Note]] and [[b]].\n",
        );
        upsert(
            &mut index,
            "notes/b.md",
            "---\ntitle: Beta Note\n---\n# B\n",
        );

        let backlinks = index.backlinks("notes/b.md").unwrap();

        assert_eq!(backlinks.len(), 2);
        assert_eq!(backlinks[0].path, "notes/a.md");
        assert_eq!(backlinks[0].title, "A");
        assert_eq!(backlinks[0].target_raw, "Beta Note");
    }

    #[test]
    fn unresolved_links_have_no_target_path() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "[[Missing Note]]\n");

        let links = index.outgoing_links("notes/a.md").unwrap();

        assert_eq!(links.len(), 1);
        assert_eq!(links[0].target_raw, "Missing Note");
        assert_eq!(links[0].target_path, None);
        assert_eq!(links[0].kind, LinkKind::Wiki);
    }

    #[test]
    fn outgoing_links_preserve_kinds_and_order() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(
            &mut index,
            "notes/a.md",
            "[[B]] [Markdown](notes/b.md) ![Asset](assets/pic.png)\n",
        );
        upsert(&mut index, "notes/b.md", "# B\n");

        let links = index.outgoing_links("notes/a.md").unwrap();

        assert_eq!(
            links.iter().map(|link| link.kind).collect::<Vec<_>>(),
            vec![LinkKind::Wiki, LinkKind::Markdown, LinkKind::Asset]
        );
        assert_eq!(links[0].target_path, Some("notes/b.md".to_owned()));
        assert_eq!(links[1].target_path, Some("notes/b.md".to_owned()));
        assert_eq!(links[2].target_path, None);
    }

    #[test]
    fn tags_include_counts_and_sort_by_frequency() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# A\n\n#common #rare\n");
        upsert(&mut index, "notes/b.md", "# B\n\n#common\n");

        let tags = index.tags().unwrap();

        assert_eq!(
            tags,
            vec![
                TagCount {
                    tag: "common".to_owned(),
                    count: 2
                },
                TagCount {
                    tag: "rare".to_owned(),
                    count: 1
                }
            ]
        );
    }

    #[test]
    fn aliases_resolve_links() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "See [[shortcut]].\n");
        upsert(
            &mut index,
            "notes/b.md",
            "---\naliases: [shortcut, other]\n---\n# Long Name\n",
        );

        assert_eq!(
            index.resolve_link("shortcut", "notes/a.md").unwrap(),
            Some("notes/b.md".to_owned())
        );
        assert_eq!(
            index.outgoing_links("notes/a.md").unwrap()[0].target_path,
            Some("notes/b.md".to_owned())
        );
    }

    #[test]
    fn resolve_link_matches_titles_case_insensitively() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# Alpha\n");

        assert_eq!(
            index.resolve_link("ALPHA", "notes/other.md").unwrap(),
            Some("notes/a.md".to_owned())
        );
    }

    #[test]
    fn resolve_link_matches_relative_markdown_paths() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/folder/target.md", "# Target\n");

        assert_eq!(
            index
                .resolve_link("./target.md", "notes/folder/source.md")
                .unwrap(),
            Some("notes/folder/target.md".to_owned())
        );
        assert_eq!(
            index
                .resolve_link("../folder/target.md", "notes/folder/source.md")
                .unwrap(),
            Some("notes/folder/target.md".to_owned())
        );
    }

    #[test]
    fn resolve_link_handles_anchors_and_ignores_external_urls() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# Alpha\n");

        assert_eq!(
            index.resolve_link("Alpha#section", "notes/x.md").unwrap(),
            Some("notes/a.md".to_owned())
        );
        assert_eq!(
            index
                .resolve_link("https://example.com/a.md", "notes/x.md")
                .unwrap(),
            None
        );
        assert_eq!(
            index
                .resolve_link("mailto:hello@example.com", "notes/x.md")
                .unwrap(),
            None
        );
    }

    #[test]
    fn resolve_link_matches_file_stems() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(
            &mut index,
            "notes/deep/unique-stem.md",
            "# Something Else\n",
        );

        assert_eq!(
            index.resolve_link("unique-stem", "notes/x.md").unwrap(),
            Some("notes/deep/unique-stem.md".to_owned())
        );
    }

    #[test]
    fn graph_contains_nodes_and_resolved_and_unresolved_edges() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# A\n\n[[B]] [[Missing]]\n");
        upsert(&mut index, "notes/b.md", "# B\n");

        let graph = index.graph().unwrap();

        assert_eq!(
            graph.nodes,
            vec![
                GraphNode {
                    path: "notes/a.md".to_owned(),
                    title: "A".to_owned()
                },
                GraphNode {
                    path: "notes/b.md".to_owned(),
                    title: "B".to_owned()
                }
            ]
        );
        assert_eq!(graph.edges.len(), 2);
        assert_eq!(graph.edges[0].target, Some("notes/b.md".to_owned()));
        assert_eq!(graph.edges[1].target, None);
    }

    #[test]
    fn index_path_hashes_ids_and_stays_under_the_config_directory() {
        let config = PathBuf::from("/config");
        let id = "00000000-0000-4000-8000-000000000001";

        let path = index_path(&config, id);

        assert_eq!(
            path,
            config
                .join(INDEX_DIR)
                .join(format!("{}.sqlite3", blake3::hash(id.as_bytes()).to_hex()))
        );
        assert!(path.starts_with(&config));
        assert!(!path.to_string_lossy().contains(id));
    }

    #[test]
    fn index_path_neutralizes_malicious_ids() {
        let dir = tempdir().unwrap();
        let config = dir.path().join("config");
        let index_dir = config.join(INDEX_DIR);

        for id in [
            "../../escape",
            "/absolute/escape",
            "nested/../../escape",
            "..",
            ".",
            "vault\0id",
            "C:\\Windows\\system32",
        ] {
            let path = index_path(&config, id);
            assert_eq!(path.parent(), Some(index_dir.as_path()), "id: {id:?}");
            assert!(path.starts_with(&config), "id: {id:?}");
            assert_eq!(
                path.extension().and_then(|extension| extension.to_str()),
                Some("sqlite3")
            );
            assert!(!path.to_string_lossy().contains("escape"), "id: {id:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn open_at_creates_private_index_directories_and_files() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempdir().unwrap();
        let config = dir.path().join("config");
        let path = index_path(&config, "00000000-0000-4000-8000-000000000001");

        let index = VaultIndex::open_at(&path).unwrap();
        assert_eq!(index.schema_version().unwrap(), INDEX_SCHEMA_VERSION);

        let directory_mode = fs::metadata(path.parent().unwrap())
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        let file_mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(directory_mode, 0o700);
        assert_eq!(file_mode, 0o600);
    }

    #[test]
    fn upsert_note_bytes_uses_the_canonical_hash() {
        let mut index = VaultIndex::open_in_memory().unwrap();
        let bytes = b"\xef\xbb\xbf# Alpha\r\n\r\nBody\r\n";

        index.upsert_note_bytes("notes/a.md", bytes, 1).unwrap();

        let stored: String = index
            .connection()
            .query_row(
                "SELECT hash FROM notes WHERE path = ?1",
                ["notes/a.md"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored, crate::notes::hash_note_bytes(bytes));
    }

    #[test]
    fn every_index_error_exposes_a_stable_code() {
        let cases = [
            (
                IndexError::UnsupportedSchema {
                    found: 2,
                    supported: 1,
                },
                "unsupported_schema",
            ),
            (
                IndexError::Io {
                    path: PathBuf::from("x"),
                    source: io::Error::other("boom"),
                },
                "io_error",
            ),
        ];

        for (error, expected) in cases {
            assert_eq!(error.code(), expected);
        }
    }

    proptest! {
        #[test]
        fn index_path_never_escapes_the_config_directory(
            id in proptest::collection::vec(any::<char>(), 0..100)
                .prop_map(|chars| chars.into_iter().collect::<String>())
        ) {
            let config = PathBuf::from("/config");
            let path = index_path(&config, &id);
            prop_assert!(path.starts_with(&config));
            prop_assert_eq!(path.parent(), Some(Path::new("/config/indexes")));
            prop_assert_eq!(
                path.extension().and_then(|extension| extension.to_str()),
                Some("sqlite3")
            );
        }

        #[test]
        fn arbitrary_search_queries_do_not_fail(query in proptest::collection::vec(any::<char>(), 0..80)
            .prop_map(|chars| chars.into_iter().collect::<String>()))
        {
            let mut index = VaultIndex::open_in_memory().unwrap();
            upsert(&mut index, "notes/a.md", "# Alpha\n\nhello world\n");
            let result = index.search(&query, 10);
            prop_assert!(result.is_ok(), "query {:?} failed: {:?}", query, result.err());
        }

        #[test]
        fn link_resolution_never_panics(target in proptest::collection::vec(any::<char>(), 0..100)
            .prop_map(|chars| chars.into_iter().collect::<String>()),
            from in proptest::collection::vec(any::<char>(), 0..100)
                .prop_map(|chars| chars.into_iter().collect::<String>()))
        {
            let index = VaultIndex::open_in_memory().unwrap();
            let result = index.resolve_link(&target, &from);
            prop_assert!(result.is_ok());
        }
    }
}

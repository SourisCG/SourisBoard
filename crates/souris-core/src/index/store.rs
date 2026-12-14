use std::borrow::Borrow;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use walkdir::WalkDir;

use crate::markdown::{parse_note, LinkKind, ParsedNote};
use crate::notes::{hash_note_bytes, normalize_note_bytes, NoteSummary};

use super::helpers::{
    ensure_private_index_dir, escape_like, fts_query, has_markdown_extension, initialize_schema,
    modified_millis, normalize_index_path, prepare_index_file, rebase_index_path,
    rebase_link_target_raw, refresh_resolved_links, relative_from_root, resolve_link_connection,
    restrict_index_file, sanitize_snippet, upsert_note_connection,
};
use super::types::{
    Backlink, Graph, GraphEdge, GraphNode, IndexError, LinkRecord, SearchHit, TagCount, INDEX_DIR,
    SCHEMA, SNIPPET_MARK_CLOSE, SNIPPET_MARK_OPEN,
};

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

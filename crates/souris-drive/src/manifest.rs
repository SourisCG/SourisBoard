//! Optional SQLite manifest for sync base state and tombstones.
//!
//! The manifest stores only sync bookkeeping (relative paths, ids, hashes,
//! timestamps). OAuth tokens and file content never belong here. Schema
//! versioning uses SQLite's `user_version` pragma; an unknown newer version is
//! rejected rather than silently modified.

use std::fmt;
use std::path::Path;
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use time::OffsetDateTime;

use crate::sync::{normalize_relative_path, BaseState, Tombstone, Tombstones};

/// Current manifest schema version.
pub const MANIFEST_SCHEMA_VERSION: u32 = 1;

/// Errors produced by the optional SQLite manifest.
#[derive(Debug, thiserror::Error)]
pub enum ManifestError {
    /// SQLite reported an error.
    #[error("manifest database error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    /// The database was created by a newer, unsupported schema.
    #[error("unsupported manifest schema {found}; expected {expected}")]
    UnsupportedSchema {
        /// Version found in the database.
        found: u32,
        /// Version supported by this crate.
        expected: u32,
    },
    /// A path was absolute, escaped its root, or was otherwise not relative.
    #[error("invalid manifest path: {0}")]
    InvalidPath(String),
}

impl ManifestError {
    /// Stable, lower-snake-case code for UI/logging.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Sqlite(_) => "sqlite",
            Self::UnsupportedSchema { .. } => "unsupported_schema",
            Self::InvalidPath(_) => "invalid_path",
        }
    }
}

/// SQLite-backed sync manifest.
pub struct Manifest {
    connection: Connection,
}

impl fmt::Debug for Manifest {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.debug_struct("Manifest").finish_non_exhaustive()
    }
}

impl Manifest {
    /// Opens or creates a manifest at `path`.
    pub fn open(path: impl AsRef<Path>) -> Result<Self, ManifestError> {
        let connection = Connection::open(path)?;
        Self::from_connection(connection)
    }

    /// Opens an isolated in-memory manifest, primarily for tests.
    pub fn open_in_memory() -> Result<Self, ManifestError> {
        Self::from_connection(Connection::open_in_memory()?)
    }

    fn from_connection(connection: Connection) -> Result<Self, ManifestError> {
        connection.busy_timeout(Duration::from_secs(5))?;
        let version: u32 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        match version {
            0 => {
                connection.execute_batch(
                    "CREATE TABLE sync_bases (
                        path TEXT PRIMARY KEY NOT NULL,
                        remote_id TEXT,
                        content_hash TEXT,
                        local_modified_ms INTEGER,
                        remote_modified_ms INTEGER,
                        updated_at_ms INTEGER NOT NULL
                    );
                    CREATE TABLE tombstones (
                        path TEXT PRIMARY KEY NOT NULL,
                        remote_id TEXT,
                        deleted_at_ms INTEGER NOT NULL
                    );",
                )?;
                connection.pragma_update(None, "user_version", MANIFEST_SCHEMA_VERSION)?;
            }
            MANIFEST_SCHEMA_VERSION => {}
            found => {
                return Err(ManifestError::UnsupportedSchema {
                    found,
                    expected: MANIFEST_SCHEMA_VERSION,
                });
            }
        }
        Ok(Self { connection })
    }

    /// Returns the schema version stored in the database.
    pub fn schema_version(&self) -> Result<u32, ManifestError> {
        Ok(self
            .connection
            .pragma_query_value(None, "user_version", |row| row.get(0))?)
    }

    /// Reads the last synced base for `path`.
    pub fn get_base(&self, path: &str) -> Result<Option<BaseState>, ManifestError> {
        let path = normalize_key(path)?;
        let base = self
            .connection
            .query_row(
                "SELECT content_hash, local_modified_ms, remote_modified_ms
                 FROM sync_bases WHERE path = ?1",
                [path],
                |row| {
                    Ok(BaseState {
                        content_hash: row.get(0)?,
                        local_modified_ms: row.get(1)?,
                        remote_modified_ms: row.get(2)?,
                    })
                },
            )
            .optional()?;
        Ok(base)
    }

    /// Inserts or replaces the base for `path`.
    pub fn put_base(
        &self,
        path: &str,
        base: &BaseState,
        remote_id: Option<&str>,
        updated_at_ms: i64,
    ) -> Result<(), ManifestError> {
        let path = normalize_key(path)?;
        self.connection.execute(
            "INSERT INTO sync_bases
                (path, remote_id, content_hash, local_modified_ms, remote_modified_ms, updated_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(path) DO UPDATE SET
                remote_id = excluded.remote_id,
                content_hash = excluded.content_hash,
                local_modified_ms = excluded.local_modified_ms,
                remote_modified_ms = excluded.remote_modified_ms,
                updated_at_ms = excluded.updated_at_ms",
            params![
                path,
                remote_id,
                base.content_hash,
                base.local_modified_ms,
                base.remote_modified_ms,
                updated_at_ms
            ],
        )?;
        Ok(())
    }

    /// Removes the base for `path`, returning whether a row existed.
    pub fn remove_base(&self, path: &str) -> Result<bool, ManifestError> {
        let path = normalize_key(path)?;
        Ok(self
            .connection
            .execute("DELETE FROM sync_bases WHERE path = ?1", [path])?
            > 0)
    }

    /// Lists all bases in deterministic path order.
    pub fn list_bases(&self) -> Result<Vec<(String, BaseState)>, ManifestError> {
        let mut statement = self.connection.prepare(
            "SELECT path, content_hash, local_modified_ms, remote_modified_ms
             FROM sync_bases ORDER BY path ASC",
        )?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                BaseState {
                    content_hash: row.get(1)?,
                    local_modified_ms: row.get(2)?,
                    remote_modified_ms: row.get(3)?,
                },
            ))
        })?;
        let mut bases = Vec::new();
        for row in rows {
            bases.push(row?);
        }
        Ok(bases)
    }

    /// Removes all bases, returning the number of deleted rows.
    pub fn clear_bases(&self) -> Result<usize, ManifestError> {
        Ok(self.connection.execute("DELETE FROM sync_bases", [])?)
    }

    /// Inserts or replaces a tombstone.
    pub fn put_tombstone(&self, tombstone: &Tombstone) -> Result<(), ManifestError> {
        let path = normalize_key(&tombstone.path)?;
        self.connection.execute(
            "INSERT INTO tombstones (path, remote_id, deleted_at_ms)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(path) DO UPDATE SET
                remote_id = excluded.remote_id,
                deleted_at_ms = excluded.deleted_at_ms",
            params![path, tombstone.remote_id, tombstone.deleted_at_ms],
        )?;
        Ok(())
    }

    /// Reads a tombstone by path.
    pub fn get_tombstone(&self, path: &str) -> Result<Option<Tombstone>, ManifestError> {
        let path = normalize_key(path)?;
        let tombstone = self
            .connection
            .query_row(
                "SELECT path, remote_id, deleted_at_ms FROM tombstones WHERE path = ?1",
                [path],
                |row| {
                    Ok(Tombstone {
                        path: row.get(0)?,
                        remote_id: row.get(1)?,
                        deleted_at_ms: row.get(2)?,
                    })
                },
            )
            .optional()?;
        Ok(tombstone)
    }

    /// Loads all tombstones into the pure ordered model.
    pub fn list_tombstones(&self) -> Result<Tombstones, ManifestError> {
        let mut statement = self
            .connection
            .prepare("SELECT path, remote_id, deleted_at_ms FROM tombstones ORDER BY path ASC")?;
        let rows = statement.query_map([], |row| {
            Ok(Tombstone {
                path: row.get(0)?,
                remote_id: row.get(1)?,
                deleted_at_ms: row.get(2)?,
            })
        })?;
        let mut tombstones = Tombstones::new();
        for row in rows {
            tombstones.insert(row?);
        }
        Ok(tombstones)
    }

    /// Removes a tombstone, returning whether a row existed.
    pub fn remove_tombstone(&self, path: &str) -> Result<bool, ManifestError> {
        let path = normalize_key(path)?;
        Ok(self
            .connection
            .execute("DELETE FROM tombstones WHERE path = ?1", [path])?
            > 0)
    }

    /// Prunes tombstones at or beyond `retention_ms` of age.
    pub fn prune_tombstones(&self, now_ms: i64, retention_ms: i64) -> Result<usize, ManifestError> {
        Ok(self.connection.execute(
            "DELETE FROM tombstones WHERE ?1 - deleted_at_ms >= ?2",
            params![now_ms, retention_ms],
        )?)
    }

    /// Records the current time as the manifest update timestamp.
    pub fn now_ms() -> i64 {
        let now = OffsetDateTime::now_utc();
        i64::try_from(now.unix_timestamp_nanos() / 1_000_000).unwrap_or(i64::MAX)
    }
}

fn normalize_key(path: &str) -> Result<String, ManifestError> {
    match normalize_relative_path(path) {
        Some(path) if !path.is_empty() => Ok(path),
        _ => Err(ManifestError::InvalidPath(path.to_owned())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn in_memory_manifest_reports_schema_version() {
        let manifest = Manifest::open_in_memory().unwrap();
        assert_eq!(manifest.schema_version().unwrap(), MANIFEST_SCHEMA_VERSION);
        assert!(manifest.list_bases().unwrap().is_empty());
        assert!(manifest.list_tombstones().unwrap().is_empty());
    }

    #[test]
    fn base_state_round_trips_and_updates() {
        let manifest = Manifest::open_in_memory().unwrap();
        let base = BaseState::new("hash-1").with_timestamps(10, 20);
        manifest
            .put_base("Notes/a.md", &base, Some("remote-1"), 100)
            .unwrap();
        assert_eq!(manifest.get_base("Notes/a.md").unwrap(), Some(base.clone()));

        let updated = BaseState::new("hash-2");
        manifest
            .put_base("Notes/a.md", &updated, Some("remote-1"), 200)
            .unwrap();
        assert_eq!(manifest.get_base("Notes/a.md").unwrap(), Some(updated));
        assert!(manifest.remove_base("Notes/a.md").unwrap());
        assert!(!manifest.remove_base("Notes/a.md").unwrap());
        assert_eq!(manifest.get_base("Notes/a.md").unwrap(), None);
    }

    #[test]
    fn bases_are_listed_in_deterministic_order_and_clearable() {
        let manifest = Manifest::open_in_memory().unwrap();
        manifest
            .put_base("b.md", &BaseState::new("b"), None, 1)
            .unwrap();
        manifest
            .put_base("a.md", &BaseState::new("a"), None, 1)
            .unwrap();
        let paths: Vec<_> = manifest
            .list_bases()
            .unwrap()
            .into_iter()
            .map(|(path, _)| path)
            .collect();
        assert_eq!(paths, ["a.md", "b.md"]);
        assert_eq!(manifest.clear_bases().unwrap(), 2);
        assert!(manifest.list_bases().unwrap().is_empty());
    }

    #[test]
    fn tombstone_round_trip_and_prune() {
        let manifest = Manifest::open_in_memory().unwrap();
        let old = Tombstone::new("old.md", None, 100);
        let recent = Tombstone::new("recent.md", Some("id".to_owned()), 900);
        manifest.put_tombstone(&old).unwrap();
        manifest.put_tombstone(&recent).unwrap();

        assert_eq!(manifest.get_tombstone("old.md").unwrap(), Some(old));
        let tombstones = manifest.list_tombstones().unwrap();
        assert_eq!(tombstones.len(), 2);
        assert_eq!(
            tombstones
                .iter()
                .map(|(path, _)| path.as_str())
                .collect::<Vec<_>>(),
            ["old.md", "recent.md"]
        );

        assert_eq!(manifest.prune_tombstones(1000, 500).unwrap(), 1);
        assert!(manifest.get_tombstone("old.md").unwrap().is_none());
        assert!(manifest.remove_tombstone("recent.md").unwrap());
        assert!(!manifest.remove_tombstone("recent.md").unwrap());
    }

    #[test]
    fn manifest_persists_across_reopen() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sync.sqlite");
        {
            let manifest = Manifest::open(&path).unwrap();
            manifest
                .put_base(
                    "Notes/persist.md",
                    &BaseState::new("persisted"),
                    Some("remote"),
                    123,
                )
                .unwrap();
            manifest
                .put_tombstone(&Tombstone::new("Notes/gone.md", None, 456))
                .unwrap();
        }
        let reopened = Manifest::open(&path).unwrap();
        assert_eq!(
            reopened
                .get_base("Notes/persist.md")
                .unwrap()
                .unwrap()
                .content_hash
                .as_deref(),
            Some("persisted")
        );
        assert!(reopened.get_tombstone("Notes/gone.md").unwrap().is_some());
    }

    #[test]
    fn newer_schema_is_rejected() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("newer.sqlite");
        {
            let connection = Connection::open(&path).unwrap();
            connection
                .pragma_update(None, "user_version", 99_u32)
                .unwrap();
        }
        let error = Manifest::open(&path).unwrap_err();
        assert_eq!(error.code(), "unsupported_schema");
        assert!(matches!(
            error,
            ManifestError::UnsupportedSchema {
                found: 99,
                expected: MANIFEST_SCHEMA_VERSION
            }
        ));
    }

    #[test]
    fn invalid_paths_are_rejected_without_writes() {
        let manifest = Manifest::open_in_memory().unwrap();
        for path in ["", "../outside.md", "/absolute.md", "a/../b.md"] {
            let error = manifest
                .put_base(path, &BaseState::new("h"), None, 1)
                .unwrap_err();
            assert_eq!(error.code(), "invalid_path", "{path}");
            assert!(manifest.get_base(path).is_err());
        }
        assert!(manifest.list_bases().unwrap().is_empty());
    }

    #[test]
    fn normalized_paths_are_stored_canonically() {
        let manifest = Manifest::open_in_memory().unwrap();
        manifest
            .put_base("./Notes//a.md", &BaseState::new("h"), None, 1)
            .unwrap();
        assert!(manifest.get_base("Notes/a.md").unwrap().is_some());
    }

    #[test]
    fn non_database_file_surfaces_sqlite_error() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("not-db.txt");
        std::fs::write(&path, "definitely not sqlite").unwrap();
        let error = Manifest::open(&path).unwrap_err();
        assert_eq!(error.code(), "sqlite");
    }

    #[test]
    fn now_ms_is_positive() {
        assert!(Manifest::now_ms() > 0);
    }
}

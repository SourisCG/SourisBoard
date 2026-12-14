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
#[path = "unit_tests/manifest.rs"]
mod tests;

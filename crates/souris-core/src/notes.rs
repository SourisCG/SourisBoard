//! Note lifecycle operations over a vault root.
//!
//! All public methods accept vault-relative paths. Absolute paths, parent
//! traversal, and symlinks that resolve outside the vault are rejected before
//! any read or write happens. Writes reuse the crate's atomic write helper and
//! always store LF line endings.

use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use time::format_description::FormatItem;
use time::macros::format_description;
use time::OffsetDateTime;
use unicode_normalization::UnicodeNormalization;
use walkdir::WalkDir;

use crate::fsutil;

/// Default directory for newly created notes.
pub const NOTES_DIR: &str = "notes";
/// Reserved directory for recoverable deletions.
pub const TRASH_DIR: &str = ".trash";
/// Allowed note extension, without the dot.
pub const NOTE_EXTENSION: &str = "md";
/// Maximum number of Unicode scalar values in a generated slug.
pub const MAX_SLUG_LEN: usize = 120;

const TRASH_TIMESTAMP_FORMAT: &[FormatItem<'static>] =
    format_description!("[year][month][day]T[hour][minute][second].[subsecond digits:3]Z");

/// A note as stored on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteFile {
    /// Vault-relative path using `/` separators.
    pub path: String,
    /// UTF-8 content with LF line endings.
    pub content: String,
    /// BLAKE3 hash of the content, lowercase hexadecimal.
    pub hash: String,
    /// Last modification time in milliseconds since the Unix epoch.
    pub mtime: i64,
}

/// Lightweight note metadata returned by [`NoteService::list_notes`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    /// Vault-relative path using `/` separators.
    pub path: String,
    /// Resolved note title.
    pub title: String,
    /// BLAKE3 hash of the content.
    pub hash: String,
    /// Last modification time in milliseconds since the Unix epoch.
    pub mtime: i64,
}

/// Result of a successful save.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    /// Vault-relative path using `/` separators.
    pub path: String,
    /// BLAKE3 hash of the stored content.
    pub hash: String,
    /// Last modification time in milliseconds since the Unix epoch.
    pub mtime: i64,
    /// Whether the file did not exist before this save.
    pub created: bool,
}

/// Result of a recoverable deletion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteResult {
    /// Original vault-relative path.
    pub path: String,
    /// Vault-relative path inside `.trash/`.
    pub trash_path: String,
}

/// Errors raised by note operations.
#[derive(Debug, thiserror::Error)]
pub enum NoteError {
    /// A path, title, or generated name is not acceptable.
    #[error("invalid note name: {reason}")]
    InvalidName {
        /// Human-readable explanation.
        reason: String,
    },
    /// The requested path does not exist.
    #[error("path not found: {path}")]
    PathNotFound {
        /// Missing path.
        path: PathBuf,
    },
    /// The operating system denied access.
    #[error("permission denied: {path}")]
    PermissionDenied {
        /// Path that could not be accessed.
        path: PathBuf,
    },
    /// The caller's expected hash no longer matches the file on disk.
    #[error("content conflict at {path}")]
    ContentConflict {
        /// Vault-relative path.
        path: PathBuf,
        /// Hash supplied by the caller.
        expected: String,
        /// Hash currently on disk.
        actual: String,
    },
    /// Any other I/O failure.
    #[error("I/O error at {path}: {source}")]
    Io {
        /// Path involved in the failure.
        path: PathBuf,
        /// Underlying I/O error.
        #[source]
        source: io::Error,
    },
}

impl NoteError {
    /// Stable machine-readable error code, suitable for the Tauri boundary.
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidName { .. } => "invalid_name",
            Self::PathNotFound { .. } => "path_not_found",
            Self::PermissionDenied { .. } => "permission_denied",
            Self::ContentConflict { .. } => "content_conflict",
            Self::Io { .. } => "io_error",
        }
    }
}

/// Note operations scoped to one vault root.
#[derive(Debug, Clone)]
pub struct NoteService {
    root: PathBuf,
}

impl NoteService {
    /// Opens a note service for an existing vault root.
    ///
    /// The root is canonicalized once so every later path check compares
    /// canonical paths.
    pub fn new(root: impl AsRef<Path>) -> Result<Self, NoteError> {
        let root = root.as_ref();
        let canonical = fs::canonicalize(root).map_err(|error| map_io(error, root))?;
        if !canonical.is_dir() {
            return Err(NoteError::InvalidName {
                reason: format!("vault root is not a directory: {}", root.display()),
            });
        }
        Ok(Self { root: canonical })
    }

    /// Canonical vault root.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Creates a new note and returns its path, content, hash, and mtime.
    ///
    /// `folder` is a vault-relative directory; when omitted, notes are placed
    /// in `notes/`. Duplicate titles receive `-2`, `-3`, ... suffixes.
    pub fn create_note(&self, folder: Option<&str>, title: &str) -> Result<NoteFile, NoteError> {
        let title = title.trim();
        if title.is_empty() {
            return Err(NoteError::InvalidName {
                reason: "note title cannot be empty".to_owned(),
            });
        }
        if title.contains(['\0', '\n', '\r']) {
            return Err(NoteError::InvalidName {
                reason: "note title cannot contain control characters".to_owned(),
            });
        }

        let folder = match folder {
            Some(folder) if folder.trim().is_empty() => String::new(),
            Some(folder) => normalize_relative_path(folder, false)?,
            None => NOTES_DIR.to_owned(),
        };
        let slug = slugify(title);

        let mut counter = 1usize;
        let relative = loop {
            let filename = slug_filename(&slug, counter);
            let candidate = join_relative(&folder, &filename);
            if !self.path_exists(&candidate)? {
                break candidate;
            }
            counter += 1;
            if counter > 1_000_000 {
                return Err(NoteError::InvalidName {
                    reason: "could not find a free note name".to_owned(),
                });
            }
        };

        let content = format!("# {title}\n");
        let path = self.root.join(&relative);
        self.ensure_safe_parent(&path)?;
        fsutil::atomic_write(&path, content.as_bytes()).map_err(|error| map_io(error, &path))?;
        let metadata = fs::metadata(&path).map_err(|error| map_io(error, &path))?;

        Ok(NoteFile {
            path: relative,
            hash: hash_content(&content),
            content,
            mtime: modified_millis(&metadata),
        })
    }

    /// Creates `notes/<folder>` (or `notes/` for `None`) safely.
    ///
    /// Returns the normalized vault-relative directory path. Existing folders
    /// are accepted, traversal/absolute paths are rejected, and symlinks that
    /// escape the vault root are refused before anything is created.
    pub fn create_folder(&self, folder: Option<&str>) -> Result<String, NoteError> {
        let relative = match folder {
            None => NOTES_DIR.to_owned(),
            Some(folder) => {
                let folder = folder.trim();
                if folder.is_empty() {
                    NOTES_DIR.to_owned()
                } else {
                    let normalized = normalize_relative_path(folder, false)?;
                    if normalized == NOTES_DIR || normalized.starts_with("notes/") {
                        normalized
                    } else {
                        format!("{NOTES_DIR}/{normalized}")
                    }
                }
            }
        };

        let path = self.root.join(&relative);
        self.ensure_safe_parent(&path)?;
        fs::create_dir_all(&path).map_err(|error| map_io(error, &path))?;
        let canonical = fs::canonicalize(&path).map_err(|error| map_io(error, &path))?;
        if !canonical.starts_with(&self.root) {
            return Err(NoteError::InvalidName {
                reason: format!("path escapes the vault root: {relative}"),
            });
        }

        Ok(relative)
    }

    /// Atomically moves a note to a new vault-relative path.
    ///
    /// The source must exist and the target must be a new `.md` file; existing
    /// targets are never overwritten. Returns the note with refreshed
    /// title/hash/mtime metadata.
    pub fn rename_note(&self, old_path: &str, new_path: &str) -> Result<NoteFile, NoteError> {
        let (_, source) = self.existing_note(old_path)?;
        let new_relative = normalize_relative_path(new_path, true)?;
        let target = self.root.join(&new_relative);

        match fs::symlink_metadata(&target) {
            Ok(_) => {
                return Err(NoteError::InvalidName {
                    reason: format!("target already exists: {new_relative}"),
                });
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(error, &target)),
        }

        self.ensure_safe_parent(&target)?;
        fs::rename(&source, &target).map_err(|error| map_io(error, &source))?;

        let bytes = fs::read(&target).map_err(|error| map_io(error, &target))?;
        let content = normalize_note_bytes(&bytes);
        let metadata = fs::metadata(&target).map_err(|error| map_io(error, &target))?;

        Ok(NoteFile {
            path: new_relative,
            hash: hash_content(&content),
            content,
            mtime: modified_millis(&metadata),
        })
    }

    /// Reads a note by vault-relative path.
    pub fn read_note(&self, relative_path: &str) -> Result<NoteFile, NoteError> {
        let (relative, path) = self.existing_note(relative_path)?;
        let bytes = fs::read(&path).map_err(|error| map_io(error, &path))?;
        let content = normalize_note_bytes(&bytes);
        let metadata = fs::metadata(&path).map_err(|error| map_io(error, &path))?;

        Ok(NoteFile {
            path: relative,
            hash: hash_content(&content),
            content,
            mtime: modified_millis(&metadata),
        })
    }

    /// Saves a note, optionally requiring the current content hash.
    ///
    /// When `expected_hash` is present and the file changed since it was read,
    /// [`NoteError::ContentConflict`] is returned and nothing is written.
    pub fn save_note(
        &self,
        relative_path: &str,
        content: &str,
        expected_hash: Option<&str>,
    ) -> Result<SaveResult, NoteError> {
        let relative = normalize_relative_path(relative_path, true)?;
        let path = self.root.join(&relative);
        let content = normalize_note_text(content);

        let exists = match fs::symlink_metadata(&path) {
            Ok(_) => true,
            Err(error) if error.kind() == ErrorKind::NotFound => false,
            Err(error) => return Err(map_io(error, &path)),
        };

        if exists {
            let (_, existing_path) = self.existing_note(&relative)?;
            let current =
                fs::read(&existing_path).map_err(|error| map_io(error, &existing_path))?;
            let current = normalize_note_bytes(&current);
            let actual = hash_content(&current);
            if let Some(expected) = expected_hash {
                if expected != actual {
                    return Err(NoteError::ContentConflict {
                        path: PathBuf::from(&relative),
                        expected: expected.to_owned(),
                        actual,
                    });
                }
            }
        } else {
            if expected_hash.is_some() {
                return Err(NoteError::PathNotFound {
                    path: PathBuf::from(&relative),
                });
            }
            self.ensure_safe_parent(&path)?;
        }

        fsutil::atomic_write(&path, content.as_bytes()).map_err(|error| map_io(error, &path))?;
        let metadata = fs::metadata(&path).map_err(|error| map_io(error, &path))?;

        Ok(SaveResult {
            path: relative,
            hash: hash_content(&content),
            mtime: modified_millis(&metadata),
            created: !exists,
        })
    }

    /// Moves a note into `.trash/<timestamp>/<original-path>`.
    pub fn delete_note(&self, relative_path: &str) -> Result<DeleteResult, NoteError> {
        let (relative, path) = self.existing_note(relative_path)?;
        let stamp = OffsetDateTime::now_utc()
            .format(TRASH_TIMESTAMP_FORMAT)
            .expect("the built-in trash timestamp format is valid");

        let mut counter = 1usize;
        let trash_path = loop {
            let directory = if counter == 1 {
                format!("{TRASH_DIR}/{stamp}")
            } else {
                format!("{TRASH_DIR}/{stamp}-{counter}")
            };
            let candidate = join_relative(&directory, &relative);
            if !self.path_exists(&candidate)? {
                break candidate;
            }
            counter += 1;
            if counter > 1_000_000 {
                return Err(NoteError::InvalidName {
                    reason: "could not find a free trash path".to_owned(),
                });
            }
        };

        let destination = self.root.join(&trash_path);
        self.ensure_safe_parent(&destination)?;
        fs::rename(&path, &destination).map_err(|error| map_io(error, &path))?;

        Ok(DeleteResult {
            path: relative,
            trash_path,
        })
    }

    /// Lists every vault-relative note folder, including empty ones.
    ///
    /// Hidden directories (including `.trash/`) and symbolic links are skipped,
    /// and the result is sorted in deterministic path order. The `notes` root is
    /// included when it exists.
    pub fn list_folders(&self) -> Result<Vec<String>, NoteError> {
        let notes_root = self.root.join(NOTES_DIR);
        if !notes_root.is_dir() {
            return Ok(Vec::new());
        }

        let mut folders = Vec::new();
        let walker = WalkDir::new(&notes_root)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| {
                if entry.depth() == 0 {
                    return true;
                }
                if entry.file_type().is_symlink() {
                    return false;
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
                    .unwrap_or_else(|| self.root.clone());
                NoteError::Io {
                    path,
                    source: io::Error::other(error),
                }
            })?;
            if entry.file_type().is_symlink() || !entry.file_type().is_dir() {
                continue;
            }
            folders.push(relative_from_root(&self.root, entry.path())?);
        }

        folders.sort();
        Ok(folders)
    }

    /// Atomically moves a folder subtree to a new vault-relative location.
    ///
    /// Missing parent directories are created, existing targets are never
    /// overwritten, and the `notes` root cannot be renamed. Returns every moved
    /// Markdown note as `(old_path, new_path)` pairs in deterministic order.
    pub fn rename_folder(
        &self,
        old_folder: &str,
        new_folder: &str,
    ) -> Result<Vec<(String, String)>, NoteError> {
        let old_relative = normalize_relative_path(old_folder, false)?;
        if old_relative == NOTES_DIR {
            return Err(NoteError::InvalidName {
                reason: "the notes root cannot be renamed".to_owned(),
            });
        }
        let (old_relative, source) = self.existing_directory(&old_relative)?;

        let new_relative = normalize_relative_path(new_folder, false)?;
        if new_relative == NOTES_DIR {
            return Err(NoteError::InvalidName {
                reason: "the notes root cannot be overwritten".to_owned(),
            });
        }
        if new_relative == old_relative || new_relative.starts_with(&format!("{old_relative}/")) {
            return Err(NoteError::InvalidName {
                reason: format!("cannot move a folder into itself: {new_relative}"),
            });
        }

        let target = self.root.join(&new_relative);
        match fs::symlink_metadata(&target) {
            Ok(_) => {
                return Err(NoteError::InvalidName {
                    reason: format!("target already exists: {new_relative}"),
                });
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(error, &target)),
        }

        let old_prefix = format!("{old_relative}/");
        let mut moved = Vec::new();
        let walker = WalkDir::new(&source)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| {
                if entry.depth() == 0 {
                    return true;
                }
                if entry.file_type().is_symlink() {
                    return false;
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
                    .unwrap_or_else(|| source.clone());
                NoteError::Io {
                    path,
                    source: io::Error::other(error),
                }
            })?;
            if entry.file_type().is_symlink()
                || !entry.file_type().is_file()
                || !has_markdown_extension(entry.path())
            {
                continue;
            }
            let old_path = relative_from_root(&self.root, entry.path())?;
            let suffix =
                old_path
                    .strip_prefix(&old_prefix)
                    .ok_or_else(|| NoteError::InvalidName {
                        reason: format!("path is outside the renamed folder: {old_path}"),
                    })?;
            let new_path = format!("{new_relative}/{suffix}");
            moved.push((old_path, new_path));
        }

        moved.sort_by(|left, right| left.0.cmp(&right.0));
        self.ensure_safe_parent(&target)?;
        fs::rename(&source, &target).map_err(|error| map_io(error, &source))?;
        Ok(moved)
    }

    /// Moves an entire note folder into `.trash/<timestamp>/<original-path>`.
    ///
    /// The `notes` root cannot be deleted and escaping paths are rejected.
    pub fn delete_folder(&self, folder: &str) -> Result<(), NoteError> {
        let relative = normalize_relative_path(folder, false)?;
        if relative == NOTES_DIR {
            return Err(NoteError::InvalidName {
                reason: "the notes root cannot be deleted".to_owned(),
            });
        }
        let (relative, source) = self.existing_directory(&relative)?;

        let stamp = OffsetDateTime::now_utc()
            .format(TRASH_TIMESTAMP_FORMAT)
            .expect("the built-in trash timestamp format is valid");

        let mut counter = 1usize;
        let trash_path = loop {
            let directory = if counter == 1 {
                format!("{TRASH_DIR}/{stamp}")
            } else {
                format!("{TRASH_DIR}/{stamp}-{counter}")
            };
            let candidate = join_relative(&directory, &relative);
            if !self.path_exists(&candidate)? {
                break candidate;
            }
            counter += 1;
            if counter > 1_000_000 {
                return Err(NoteError::InvalidName {
                    reason: "could not find a free trash path".to_owned(),
                });
            }
        };

        let destination = self.root.join(&trash_path);
        self.ensure_safe_parent(&destination)?;
        fs::rename(&source, &destination).map_err(|error| map_io(error, &source))?;
        Ok(())
    }

    /// Lists all notes below the vault root in deterministic path order.
    ///
    /// Hidden directories (including `.trash/` and `.sourisboard/`) and
    /// symbolic links are skipped.
    pub fn list_notes(&self) -> Result<Vec<NoteSummary>, NoteError> {
        let mut notes = Vec::new();

        let walker = WalkDir::new(&self.root)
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
                    .unwrap_or_else(|| self.root.clone());
                NoteError::Io {
                    path,
                    source: io::Error::other(error),
                }
            })?;
            if !entry.file_type().is_file() || !has_markdown_extension(entry.path()) {
                continue;
            }

            let path = entry.path();
            let relative = relative_from_root(&self.root, path)?;
            let bytes = fs::read(path).map_err(|error| map_io(error, path))?;
            let content = normalize_note_bytes(&bytes);
            let stem = path
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned())
                .unwrap_or_default();
            let title = crate::markdown::display_title_from_note(&stem, &content);
            let metadata = fs::metadata(path).map_err(|error| map_io(error, path))?;

            notes.push(NoteSummary {
                path: relative,
                title,
                hash: hash_content(&content),
                mtime: modified_millis(&metadata),
            });
        }

        notes.sort_by(|left, right| left.path.cmp(&right.path));
        Ok(notes)
    }

    fn path_exists(&self, relative: &str) -> Result<bool, NoteError> {
        let path = self.root.join(relative);
        match fs::symlink_metadata(&path) {
            Ok(_) => Ok(true),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(false),
            Err(error) => Err(map_io(error, &path)),
        }
    }

    fn existing_note(&self, relative_path: &str) -> Result<(String, PathBuf), NoteError> {
        let relative = normalize_relative_path(relative_path, true)?;
        let path = self.root.join(&relative);

        fs::symlink_metadata(&path).map_err(|error| map_io(error, &path))?;
        let canonical = fs::canonicalize(&path).map_err(|error| map_io(error, &path))?;
        if !canonical.starts_with(&self.root) {
            return Err(NoteError::InvalidName {
                reason: format!("path escapes the vault root: {relative}"),
            });
        }
        if !canonical.is_file() {
            return Err(NoteError::PathNotFound { path });
        }
        if let Some(parent) = path.parent() {
            let parent = parent
                .canonicalize()
                .map_err(|error| map_io(error, parent))?;
            if !parent.starts_with(&self.root) {
                return Err(NoteError::InvalidName {
                    reason: format!("path escapes the vault root: {relative}"),
                });
            }
        }

        Ok((relative, path))
    }

    fn existing_directory(&self, relative_path: &str) -> Result<(String, PathBuf), NoteError> {
        let relative = normalize_relative_path(relative_path, false)?;
        let path = self.root.join(&relative);

        let metadata = fs::symlink_metadata(&path).map_err(|error| map_io(error, &path))?;
        let canonical = fs::canonicalize(&path).map_err(|error| map_io(error, &path))?;
        if !canonical.starts_with(&self.root) {
            return Err(NoteError::InvalidName {
                reason: format!("path escapes the vault root: {relative}"),
            });
        }
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err(NoteError::PathNotFound { path });
        }

        Ok((relative, path))
    }

    fn ensure_safe_parent(&self, path: &Path) -> Result<(), NoteError> {
        let parent = path.parent().unwrap_or(&self.root);
        let mut ancestor = parent;

        loop {
            match fs::symlink_metadata(ancestor) {
                Ok(_) => break,
                Err(error) if error.kind() == ErrorKind::NotFound => {
                    ancestor = ancestor.parent().ok_or_else(|| NoteError::InvalidName {
                        reason: format!("path escapes the vault root: {}", path.display()),
                    })?;
                    if !ancestor.starts_with(&self.root) {
                        return Err(NoteError::InvalidName {
                            reason: format!("path escapes the vault root: {}", path.display()),
                        });
                    }
                }
                Err(error) => return Err(map_io(error, ancestor)),
            }
        }

        let canonical = ancestor
            .canonicalize()
            .map_err(|error| map_io(error, ancestor))?;
        if !canonical.starts_with(&self.root) {
            return Err(NoteError::InvalidName {
                reason: format!("path escapes the vault root: {}", path.display()),
            });
        }

        fs::create_dir_all(parent).map_err(|error| map_io(error, parent))?;
        let canonical = parent
            .canonicalize()
            .map_err(|error| map_io(error, parent))?;
        if !canonical.starts_with(&self.root) {
            return Err(NoteError::InvalidName {
                reason: format!("path escapes the vault root: {}", path.display()),
            });
        }
        Ok(())
    }
}

/// Generates a safe filename stem from a human-readable title.
///
/// The result is NFKC-normalized, lowercased, contains no Windows-invalid
/// characters, collapses dashes, avoids trailing dots/spaces, and is limited to
/// [`MAX_SLUG_LEN`] Unicode scalar values. Windows device names are prefixed
/// with an underscore. An input with no usable characters becomes `untitled`.
pub fn slugify(input: &str) -> String {
    let normalized: String = input.nfkc().collect();
    let mut output = String::new();
    let mut pending_dash = false;

    for ch in normalized.chars() {
        for lower in ch.to_lowercase() {
            if lower.is_whitespace() || lower == '-' {
                if !output.is_empty() {
                    pending_dash = true;
                }
            } else if is_invalid_filename_char(lower) {
                // Strip invalid characters rather than replacing them.
            } else {
                if pending_dash && !output.ends_with('-') {
                    output.push('-');
                }
                pending_dash = false;
                output.push(lower);
            }
        }
    }

    let trimmed = output.trim_matches(|ch: char| ch == '-' || ch == '.' || ch == '_');
    let mut slug = truncate_slug(trimmed, MAX_SLUG_LEN);
    if slug.is_empty() {
        slug.push_str("untitled");
    }
    if is_windows_reserved(&slug) {
        slug.insert(0, '_');
        slug = truncate_slug(&slug, MAX_SLUG_LEN);
    }
    slug
}

/// Normalizes note text to the canonical form used for hashing and storage.
///
/// A leading UTF-8 BOM is stripped and CRLF/CR line endings become LF. This is
/// the single definition shared by [`NoteService`] and the search index.
pub fn normalize_note_text(content: &str) -> String {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    normalize_document(content)
}

/// Decodes note bytes lossily and returns canonical UTF-8 note text.
///
/// Invalid UTF-8 is replaced with U+FFFD instead of being skipped, so the file
/// still receives a stable hash in both note and index code paths.
pub fn normalize_note_bytes(bytes: &[u8]) -> String {
    normalize_note_text(&String::from_utf8_lossy(bytes))
}

/// Returns the canonical lowercase hexadecimal BLAKE3 hash of raw note bytes.
pub fn hash_note_bytes(bytes: &[u8]) -> String {
    hash_content(&normalize_note_bytes(bytes))
}

/// Returns the canonical lowercase hexadecimal BLAKE3 hash of note text.
///
/// The input is normalized first (BOM stripped, CRLF/CR to LF), so the same
/// logical note always produces the same hash regardless of the source
/// platform's line endings.
pub fn hash_content(content: &str) -> String {
    blake3::hash(normalize_note_text(content).as_bytes())
        .to_hex()
        .to_string()
}

fn slug_filename(slug: &str, counter: usize) -> String {
    if counter <= 1 {
        return format!("{slug}.{NOTE_EXTENSION}");
    }
    let suffix = format!("-{counter}");
    let max_base = MAX_SLUG_LEN.saturating_sub(suffix.chars().count());
    let base = truncate_slug(slug, max_base);
    format!("{base}{suffix}.{NOTE_EXTENSION}")
}

fn truncate_slug(value: &str, max: usize) -> String {
    let mut truncated: String = value.chars().take(max).collect();
    while truncated.ends_with(['-', '.', '_']) {
        truncated.pop();
    }
    truncated
}

fn is_invalid_filename_char(ch: char) -> bool {
    ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
}

fn is_windows_reserved(value: &str) -> bool {
    let base = value
        .split('.')
        .next()
        .unwrap_or(value)
        .to_ascii_lowercase();
    if matches!(
        base.as_str(),
        "con" | "prn" | "aux" | "nul" | "conin$" | "conout$"
    ) {
        return true;
    }
    for prefix in ["com", "lpt"] {
        if let Some(digit) = base.strip_prefix(prefix) {
            if digit.len() == 1 && matches!(digit.as_bytes()[0], b'1'..=b'9') {
                return true;
            }
        }
    }
    false
}

fn normalize_relative_path(input: &str, require_markdown: bool) -> Result<String, NoteError> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(NoteError::InvalidName {
            reason: "path cannot be empty".to_owned(),
        });
    }
    if trimmed != input {
        return Err(NoteError::InvalidName {
            reason: "paths cannot have leading or trailing whitespace".to_owned(),
        });
    }
    let input = trimmed;
    if input.contains('\0') {
        return Err(NoteError::InvalidName {
            reason: "path cannot contain NUL bytes".to_owned(),
        });
    }

    let normalized = input.replace('\\', "/");
    if normalized.starts_with('/')
        || normalized.starts_with("//")
        || Path::new(&normalized).is_absolute()
        || is_windows_drive_path(&normalized)
    {
        return Err(NoteError::InvalidName {
            reason: format!("absolute paths are not allowed: {input}"),
        });
    }

    let mut parts = Vec::new();
    for part in normalized.split('/') {
        if part.is_empty() {
            return Err(NoteError::InvalidName {
                reason: format!("path contains an empty segment: {input}"),
            });
        }
        if part == "." {
            continue;
        }
        if part == ".." {
            return Err(NoteError::InvalidName {
                reason: format!("parent traversal is not allowed: {input}"),
            });
        }
        if part.contains(':') {
            return Err(NoteError::InvalidName {
                reason: format!("path contains a colon: {input}"),
            });
        }
        if part.ends_with(' ')
            || part.ends_with('.')
            || part.split('.').any(|piece| piece.ends_with(' '))
        {
            return Err(NoteError::InvalidName {
                reason: format!("path segment has a trailing dot or space: {input}"),
            });
        }
        parts.push(part);
    }

    if parts.is_empty() {
        return Err(NoteError::InvalidName {
            reason: "path cannot be empty".to_owned(),
        });
    }

    if require_markdown {
        let filename = parts.last().copied().unwrap_or_default();
        let extension = Path::new(filename)
            .extension()
            .and_then(|extension| extension.to_str());
        if !extension
            .map(|extension| extension.eq_ignore_ascii_case(NOTE_EXTENSION))
            .unwrap_or(false)
        {
            return Err(NoteError::InvalidName {
                reason: format!("notes must use the .{NOTE_EXTENSION} extension: {input}"),
            });
        }
    }

    Ok(parts.join("/"))
}

fn is_windows_drive_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

fn join_relative(directory: &str, filename: &str) -> String {
    if directory.is_empty() {
        filename.to_owned()
    } else {
        format!("{directory}/{filename}")
    }
}

fn has_markdown_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.eq_ignore_ascii_case(NOTE_EXTENSION))
        .unwrap_or(false)
}

fn relative_from_root(root: &Path, path: &Path) -> Result<String, NoteError> {
    let relative = path
        .strip_prefix(root)
        .map_err(|_| NoteError::InvalidName {
            reason: format!("path is outside the vault root: {}", path.display()),
        })?;
    Ok(relative
        .components()
        .map(|component| component.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/"))
}

fn normalize_document(input: &str) -> String {
    if !input.contains('\r') {
        return input.to_owned();
    }
    let mut output = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            output.push('\n');
        } else {
            output.push(ch);
        }
    }
    output
}

fn modified_millis(metadata: &fs::Metadata) -> i64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn map_io(error: io::Error, path: &Path) -> NoteError {
    match error.kind() {
        ErrorKind::PermissionDenied => NoteError::PermissionDenied {
            path: path.to_path_buf(),
        },
        ErrorKind::NotFound => NoteError::PathNotFound {
            path: path.to_path_buf(),
        },
        _ => NoteError::Io {
            path: path.to_path_buf(),
            source: error,
        },
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use proptest::prelude::*;
    use tempfile::tempdir;

    use super::*;

    fn service() -> (tempfile::TempDir, NoteService) {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join(NOTES_DIR)).unwrap();
        let service = NoteService::new(dir.path()).unwrap();
        (dir, service)
    }

    #[test]
    fn create_note_uses_the_notes_folder_and_an_h1() {
        let (dir, service) = service();

        let note = service.create_note(None, "Hello World").unwrap();

        assert_eq!(note.path, "notes/hello-world.md");
        assert_eq!(note.content, "# Hello World\n");
        assert_eq!(note.hash, hash_content("# Hello World\n"));
        assert!(dir.path().join(&note.path).is_file());
        assert!(note.mtime > 0);
    }

    #[test]
    fn create_note_supports_nested_custom_folders() {
        let (dir, service) = service();

        let note = service
            .create_note(Some("notes/projects/alpha"), "Roadmap")
            .unwrap();

        assert_eq!(note.path, "notes/projects/alpha/roadmap.md");
        assert!(dir.path().join(&note.path).is_file());
    }

    #[test]
    fn create_note_deduplicates_titles() {
        let (_dir, service) = service();

        let first = service.create_note(None, "Duplicate").unwrap();
        let second = service.create_note(None, "Duplicate").unwrap();
        let third = service.create_note(None, "Duplicate").unwrap();

        assert_eq!(first.path, "notes/duplicate.md");
        assert_eq!(second.path, "notes/duplicate-2.md");
        assert_eq!(third.path, "notes/duplicate-3.md");
    }

    #[test]
    fn create_note_rejects_empty_titles() {
        let (_dir, service) = service();

        let error = service.create_note(None, "   ").unwrap_err();

        assert_eq!(error.code(), "invalid_name");
    }

    #[test]
    fn slugify_is_unicode_aware_and_normalizes() {
        assert_eq!(slugify("  Cafe\u{301}  Menu  "), "café-menu");
        assert_eq!(slugify("ＡＢＣ"), "abc");
        assert_eq!(slugify("日本語 ノート"), "日本語-ノート");
    }

    #[test]
    fn slugify_strips_windows_invalid_characters() {
        assert_eq!(slugify("a<b>c:d\"e/f\\g|h?i*j"), "abcdefghij");
    }

    #[test]
    fn slugify_avoids_reserved_windows_names() {
        assert_eq!(slugify("CON"), "_con");
        assert_eq!(slugify("nul"), "_nul");
        assert_eq!(slugify("COM1"), "_com1");
        assert_eq!(slugify("LPT9"), "_lpt9");
        assert_eq!(slugify("COM10"), "com10");
    }

    #[test]
    fn slugify_trims_trailing_dots_and_spaces() {
        assert_eq!(slugify("Title... "), "title");
        assert_eq!(
            slugify("...leading and trailing..."),
            "leading-and-trailing"
        );
    }

    #[test]
    fn slugify_collapses_dashes_and_limits_length() {
        assert_eq!(slugify("a   ---   b"), "a-b");
        let long = "é".repeat(200);
        let slug = slugify(&long);
        assert_eq!(slug.chars().count(), MAX_SLUG_LEN);
        assert!(!slug.ends_with('-'));
    }

    #[test]
    fn slugify_falls_back_for_punctuation_only_titles() {
        assert_eq!(slugify("***"), "untitled");
        assert_eq!(slugify(""), "untitled");
    }

    #[test]
    fn read_note_round_trips_content_and_hash() {
        let (dir, service) = service();
        let path = dir.path().join("notes/read.md");
        fs::write(&path, "# Read\n\nBody\n").unwrap();

        let note = service.read_note("notes/read.md").unwrap();

        assert_eq!(note.path, "notes/read.md");
        assert_eq!(note.content, "# Read\n\nBody\n");
        assert_eq!(note.hash, hash_content("# Read\n\nBody\n"));
    }

    #[test]
    fn read_note_normalizes_crlf_to_lf() {
        let (dir, service) = service();
        fs::write(dir.path().join("notes/crlf.md"), "line\r\nline\r\n").unwrap();

        let note = service.read_note("notes/crlf.md").unwrap();

        assert_eq!(note.content, "line\nline\n");
    }

    #[test]
    fn read_missing_note_returns_path_not_found() {
        let (_dir, service) = service();

        let error = service.read_note("notes/missing.md").unwrap_err();

        assert_eq!(error.code(), "path_not_found");
    }

    #[test]
    fn read_rejects_non_markdown_extensions() {
        let (dir, service) = service();
        fs::write(dir.path().join("notes/file.txt"), "text").unwrap();

        let error = service.read_note("notes/file.txt").unwrap_err();

        assert_eq!(error.code(), "invalid_name");
    }

    #[test]
    fn save_note_writes_lf_and_returns_hash() {
        let (_dir, service) = service();

        let result = service
            .save_note("notes/saved.md", "one\r\ntwo\rthree\n", None)
            .unwrap();

        assert_eq!(result.path, "notes/saved.md");
        assert!(result.created);
        assert_eq!(result.hash, hash_content("one\ntwo\nthree\n"));
        assert_eq!(
            service.read_note("notes/saved.md").unwrap().content,
            "one\ntwo\nthree\n"
        );
    }

    #[test]
    fn save_note_conflicts_when_hash_mismatches() {
        let (_dir, service) = service();
        let created = service.create_note(None, "Conflict").unwrap();

        let error = service
            .save_note(&created.path, "new", Some("not-the-hash"))
            .unwrap_err();

        assert_eq!(error.code(), "content_conflict");
        assert_eq!(
            service.read_note(&created.path).unwrap().content,
            created.content
        );
    }

    #[test]
    fn save_note_accepts_the_current_hash() {
        let (_dir, service) = service();
        let created = service.create_note(None, "Conflict").unwrap();

        let result = service
            .save_note(
                &created.path,
                "# Conflict\n\nUpdated\n",
                Some(&created.hash),
            )
            .unwrap();

        assert!(!result.created);
        assert_eq!(result.hash, hash_content("# Conflict\n\nUpdated\n"));
    }

    #[test]
    fn save_note_creates_missing_parent_directories() {
        let (dir, service) = service();

        let result = service
            .save_note("notes/deep/nested/new.md", "content", None)
            .unwrap();

        assert!(result.created);
        assert!(dir.path().join("notes/deep/nested/new.md").is_file());
    }

    #[test]
    fn save_note_with_expected_hash_requires_an_existing_file() {
        let (_dir, service) = service();

        let error = service
            .save_note("notes/missing.md", "content", Some("hash"))
            .unwrap_err();

        assert_eq!(error.code(), "path_not_found");
    }

    #[test]
    fn delete_note_moves_it_to_a_timestamped_trash_path() {
        let (dir, service) = service();
        let created = service.create_note(None, "Goodbye").unwrap();

        let deleted = service.delete_note(&created.path).unwrap();

        assert_eq!(deleted.path, created.path);
        assert!(deleted.trash_path.starts_with(".trash/"));
        assert!(deleted.trash_path.ends_with("/notes/goodbye.md"));
        assert!(!dir.path().join(&created.path).exists());
        assert_eq!(
            fs::read_to_string(dir.path().join(&deleted.trash_path)).unwrap(),
            created.content
        );
    }

    #[test]
    fn delete_missing_note_returns_path_not_found() {
        let (_dir, service) = service();

        let error = service.delete_note("notes/missing.md").unwrap_err();

        assert_eq!(error.code(), "path_not_found");
    }

    #[test]
    fn traversal_paths_are_rejected() {
        let (_dir, service) = service();
        let cases = [
            "../secret.md",
            "notes/../../secret.md",
            "notes/../secret.md",
            "/etc/passwd.md",
            "C:\\secret.md",
            "notes\\..\\secret.md",
        ];

        for path in cases {
            let error = service.read_note(path).unwrap_err();
            assert_eq!(error.code(), "invalid_name", "case: {path}");
        }
    }

    #[test]
    fn save_rejects_parent_traversal() {
        let (_dir, service) = service();

        let error = service
            .save_note("../escape.md", "content", None)
            .unwrap_err();

        assert_eq!(error.code(), "invalid_name");
    }

    #[test]
    fn path_segments_with_trailing_dots_or_spaces_are_rejected() {
        let (_dir, service) = service();

        for path in ["notes/name.md.", "notes/name .md", "notes/name.md "] {
            let error = service.read_note(path).unwrap_err();
            assert_eq!(error.code(), "invalid_name", "case: {path}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_escaping_the_root_are_rejected() {
        use std::os::unix::fs::symlink;

        let (dir, service) = service();
        let outside = tempdir().unwrap();
        let outside_file = outside.path().join("secret.md");
        fs::write(&outside_file, "# Secret\n").unwrap();
        symlink(&outside_file, dir.path().join("notes/escape.md")).unwrap();

        let error = service.read_note("notes/escape.md").unwrap_err();
        assert_eq!(error.code(), "invalid_name");

        let error = service
            .save_note("notes/escape.md", "changed", None)
            .unwrap_err();
        assert_eq!(error.code(), "invalid_name");
        assert_eq!(fs::read_to_string(&outside_file).unwrap(), "# Secret\n");
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_inside_the_root_remain_usable() {
        use std::os::unix::fs::symlink;

        let (dir, service) = service();
        fs::write(dir.path().join("notes/real.md"), "# Real\n").unwrap();
        symlink(
            dir.path().join("notes/real.md"),
            dir.path().join("notes/link.md"),
        )
        .unwrap();

        let note = service.read_note("notes/link.md").unwrap();

        assert_eq!(note.content, "# Real\n");
    }

    #[cfg(unix)]
    #[test]
    fn save_rejects_parent_symlinks_that_escape_the_root() {
        use std::os::unix::fs::symlink;

        let (dir, service) = service();
        let outside = tempdir().unwrap();
        symlink(outside.path(), dir.path().join("notes/outside")).unwrap();

        let error = service
            .save_note("notes/outside/new.md", "content", None)
            .unwrap_err();

        assert_eq!(error.code(), "invalid_name");
        assert!(!outside.path().join("new.md").exists());
    }

    #[test]
    fn list_notes_is_sorted_and_excludes_trash_and_hidden_directories() {
        let (dir, service) = service();
        fs::create_dir_all(dir.path().join("notes/nested")).unwrap();
        fs::create_dir_all(dir.path().join(".trash/old/notes")).unwrap();
        fs::create_dir_all(dir.path().join(".git")).unwrap();
        fs::write(dir.path().join("notes/zeta.md"), "# Zeta\n").unwrap();
        fs::write(dir.path().join("notes/nested/alpha.md"), "# Alpha\n").unwrap();
        fs::write(dir.path().join(".trash/old/notes/gone.md"), "# Gone\n").unwrap();
        fs::write(dir.path().join(".git/ignored.md"), "# Ignored\n").unwrap();

        let notes = service.list_notes().unwrap();

        let paths: Vec<_> = notes.iter().map(|note| note.path.as_str()).collect();
        assert_eq!(paths, vec!["notes/nested/alpha.md", "notes/zeta.md"]);
        assert_eq!(notes[0].title, "alpha");
        assert_eq!(notes[1].title, "zeta");
    }

    #[test]
    fn list_notes_keeps_filename_title_over_body_h1() {
        let (dir, service) = service();
        fs::create_dir_all(dir.path().join("notes/Diciembre")).unwrap();
        fs::write(
            dir.path().join("notes/Diciembre/12 12 26.md"),
            "# Genuinamente espero seguir esto mas que el diario fisico\n\nContenido.\n",
        )
        .unwrap();

        let notes = service.list_notes().unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].title, "12 12 26");
    }

    #[test]
    fn list_notes_hashes_match_read_note() {
        let (dir, service) = service();
        fs::write(dir.path().join("notes/hash.md"), "content\r\n").unwrap();

        let summary = service.list_notes().unwrap().remove(0);
        let note = service.read_note("notes/hash.md").unwrap();

        assert_eq!(summary.hash, note.hash);
        assert_eq!(summary.path, note.path);
    }

    #[test]
    fn every_note_error_exposes_a_stable_code() {
        let cases = [
            (
                NoteError::InvalidName {
                    reason: "bad".to_owned(),
                },
                "invalid_name",
            ),
            (
                NoteError::PathNotFound {
                    path: PathBuf::from("x"),
                },
                "path_not_found",
            ),
            (
                NoteError::PermissionDenied {
                    path: PathBuf::from("x"),
                },
                "permission_denied",
            ),
            (
                NoteError::ContentConflict {
                    path: PathBuf::from("x"),
                    expected: "a".to_owned(),
                    actual: "b".to_owned(),
                },
                "content_conflict",
            ),
            (
                NoteError::Io {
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
        fn slugify_always_produces_a_safe_stem(title in proptest::collection::vec(any::<char>(), 0..200)
            .prop_map(|chars| chars.into_iter().collect::<String>()))
        {
            let slug = slugify(&title);
            prop_assert!(!slug.is_empty());
            prop_assert!(slug.chars().count() <= MAX_SLUG_LEN);
            prop_assert!(!slug.starts_with(['-', '.']));
            if let Some(rest) = slug.strip_prefix('_') {
                prop_assert!(is_windows_reserved(rest));
            }
            prop_assert!(!slug.ends_with(['-', '.', '_']));
            prop_assert!(!slug.chars().any(is_invalid_filename_char));
            prop_assert!(!is_windows_reserved(&slug));
            prop_assert!(slug.to_lowercase() == slug);
        }

        #[test]
        fn round_trip_path_normalization_is_idempotent(path in "[A-Za-z0-9_./-]{1,80}") {
            let Ok(normalized) = normalize_relative_path(&path, true) else {
                return Ok(());
            };
            prop_assert_eq!(normalize_relative_path(&normalized, true).unwrap(), normalized);
        }
    }
}

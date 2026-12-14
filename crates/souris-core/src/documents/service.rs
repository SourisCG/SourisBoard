use std::fs;
use std::io::{self, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use time::format_description::FormatItem;
use time::macros::format_description;
use time::OffsetDateTime;
use walkdir::WalkDir;

use crate::fsutil;
use crate::notes::{slugify, MAX_SLUG_LEN};

/// Default directory for Excalidraw drawings.
pub const DRAWINGS_DIR: &str = "drawings";
/// Default directory for SourisBoard canvases.
pub const CANVASES_DIR: &str = "canvases";
/// Drawing extension without the dot.
pub const DRAWING_EXTENSION: &str = "excalidraw";
/// Drawing file suffix including the dot.
pub const DRAWING_FILE_EXTENSION: &str = ".excalidraw";
/// Canvas extension without the dot. It intentionally contains two segments.
pub const CANVAS_EXTENSION: &str = "canvas.json";
/// Canvas file suffix including the dot.
pub const CANVAS_FILE_EXTENSION: &str = ".canvas.json";
/// Reserved directory for recoverable document deletions.
pub const DOCUMENT_TRASH_DIR: &str = ".trash";
/// Maximum accepted document size in bytes (64 MiB).
pub const MAX_DOCUMENT_BYTES: usize = 64 * 1024 * 1024;
/// Default contents of a new Excalidraw drawing.
pub const DRAWING_DEFAULT_CONTENT: &str = r#"{"type":"excalidraw","version":2,"source":"sourisboard","elements":[],"appState":{},"files":{}}"#;
/// Default contents of a new SourisBoard canvas.
pub const CANVAS_DEFAULT_CONTENT: &str = r#"{"nodes":[],"edges":[]}"#;

const TRASH_TIMESTAMP_FORMAT: &[FormatItem<'static>] =
    format_description!("[year][month][day]T[hour][minute][second].[subsecond digits:3]Z");

/// Supported document formats.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DocumentKind {
    /// An Excalidraw scene stored in a `.excalidraw` file.
    Drawing,
    /// A SourisBoard node/edge canvas stored in a `.canvas.json` file.
    Canvas,
}

/// Alias for [`DocumentKind`], useful in host code.
pub type FileDocumentKind = DocumentKind;

impl DocumentKind {
    /// All supported document kinds.
    pub const ALL: [Self; 2] = [Self::Drawing, Self::Canvas];

    /// Default vault directory for this kind.
    pub const fn directory(self) -> &'static str {
        match self {
            Self::Drawing => DRAWINGS_DIR,
            Self::Canvas => CANVASES_DIR,
        }
    }

    /// File extension without the leading dot.
    pub const fn extension(self) -> &'static str {
        match self {
            Self::Drawing => DRAWING_EXTENSION,
            Self::Canvas => CANVAS_EXTENSION,
        }
    }

    /// File suffix including the leading dot.
    pub const fn suffix(self) -> &'static str {
        match self {
            Self::Drawing => DRAWING_FILE_EXTENSION,
            Self::Canvas => CANVAS_FILE_EXTENSION,
        }
    }

    /// Default JSON stored in a newly created document.
    pub const fn default_content(self) -> &'static str {
        match self {
            Self::Drawing => DRAWING_DEFAULT_CONTENT,
            Self::Canvas => CANVAS_DEFAULT_CONTENT,
        }
    }

    /// Infers a kind from a vault directory name.
    pub fn from_directory(directory: &str) -> Option<Self> {
        match directory.trim_matches('/') {
            DRAWINGS_DIR => Some(Self::Drawing),
            CANVASES_DIR => Some(Self::Canvas),
            _ => None,
        }
    }

    /// Infers a kind from an extension, with or without a leading dot.
    pub fn from_extension(extension: &str) -> Option<Self> {
        let extension = extension.trim_start_matches('.');
        if extension.eq_ignore_ascii_case(DRAWING_EXTENSION) {
            Some(Self::Drawing)
        } else if extension.eq_ignore_ascii_case(CANVAS_EXTENSION) {
            Some(Self::Canvas)
        } else {
            None
        }
    }

    /// Returns whether `path` ends with this kind's full extension.
    pub fn matches_path(self, path: impl AsRef<Path>) -> bool {
        path.as_ref()
            .file_name()
            .and_then(|name| name.to_str())
            .map(|name| self.matches_file_name(name))
            .unwrap_or(false)
    }

    /// Returns whether `file_name` ends with this kind's full extension.
    pub fn matches_file_name(self, file_name: &str) -> bool {
        let suffix = self.suffix();
        file_name.len() > suffix.len() && file_name.to_ascii_lowercase().ends_with(suffix)
    }

    /// Builds a file name from a slug and this kind's extension.
    pub fn file_name(self, slug: &str) -> String {
        format!("{slug}{}", self.suffix())
    }

    /// Extracts the title from a file name by removing the full extension.
    ///
    /// For canvases this removes `.canvas.json` as a unit rather than leaving
    /// the intermediate `.canvas` segment attached to the title.
    pub fn title_from_file_name(self, file_name: &str) -> Option<String> {
        let suffix = self.suffix();
        if !file_name.to_ascii_lowercase().ends_with(suffix) {
            return None;
        }
        let title = &file_name[..file_name.len() - suffix.len()];
        (!title.is_empty()).then(|| title.to_owned())
    }
}

/// A document as stored on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDocument {
    /// Vault-relative path using `/` separators.
    pub path: String,
    /// Title derived from the file name.
    pub title: String,
    /// Exact UTF-8 document content, including its original line endings.
    pub content: String,
    /// BLAKE3 hash of the raw content, lowercase hexadecimal.
    pub hash: String,
    /// Last modification time in milliseconds since the Unix epoch.
    pub mtime: i64,
}

/// Lightweight document metadata returned by [`FileDocumentService::list_documents`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSummary {
    /// Vault-relative path using `/` separators.
    pub path: String,
    /// Title derived from the file name.
    pub title: String,
    /// BLAKE3 hash of the file bytes, lowercase hexadecimal.
    pub hash: String,
    /// Last modification time in milliseconds since the Unix epoch.
    pub mtime: i64,
}

/// Result of a successful document save.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentResult {
    /// Vault-relative path using `/` separators.
    pub path: String,
    /// BLAKE3 hash of the stored content.
    pub hash: String,
    /// Last modification time in milliseconds since the Unix epoch.
    pub mtime: i64,
    /// Whether the file did not exist before this save.
    pub created: bool,
}

/// Result of a recoverable document deletion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteDocumentResult {
    /// Original vault-relative path.
    pub path: String,
    /// Vault-relative path inside `.trash/`.
    pub trash_path: String,
}

/// Errors raised by document operations.
#[derive(Debug, thiserror::Error)]
pub enum DocumentError {
    /// A path, title, or generated name is not acceptable.
    #[error("invalid document name: {reason}")]
    InvalidName {
        /// Human-readable explanation.
        reason: String,
    },
    /// The document body is not valid for its format or exceeds the size cap.
    #[error("invalid document content: {reason}")]
    InvalidContent {
        /// Human-readable explanation.
        reason: String,
    },
    /// The caller's expected mtime no longer matches the file on disk.
    #[error("content conflict at {path}")]
    ContentConflict {
        /// Vault-relative path.
        path: PathBuf,
        /// Mtime supplied by the caller, in milliseconds.
        expected: i64,
        /// Mtime currently on disk, in milliseconds.
        actual: i64,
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

impl DocumentError {
    /// Stable machine-readable error code, suitable for the Tauri boundary.
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidName { .. } => "invalid_name",
            Self::InvalidContent { .. } => "invalid_content",
            Self::ContentConflict { .. } => "content_conflict",
            Self::PathNotFound { .. } => "path_not_found",
            Self::PermissionDenied { .. } => "permission_denied",
            Self::Io { .. } => "io_error",
        }
    }
}

/// Drawing and canvas document operations scoped to one vault root.
#[derive(Debug, Clone)]
pub struct FileDocumentService {
    root: PathBuf,
    directory: String,
    kind: DocumentKind,
}

impl FileDocumentService {
    /// Opens a document service for `subdirectory` below an existing vault.
    ///
    /// The root is canonicalized once. `subdirectory` must be a safe relative
    /// path; missing directories are created lazily by create and save.
    pub fn new(
        root: impl AsRef<Path>,
        subdirectory: impl AsRef<str>,
        kind: DocumentKind,
    ) -> Result<Self, DocumentError> {
        let root = root.as_ref();
        let canonical = fs::canonicalize(root).map_err(|error| map_io(error, root))?;
        if !canonical.is_dir() {
            return Err(DocumentError::InvalidName {
                reason: format!("vault root is not a directory: {}", root.display()),
            });
        }

        let directory = normalize_relative_path(subdirectory.as_ref())?;
        if directory == DOCUMENT_TRASH_DIR || directory.starts_with(".trash/") {
            return Err(DocumentError::InvalidName {
                reason: "documents cannot be stored in the trash directory".to_owned(),
            });
        }

        let requested = canonical.join(&directory);
        match fsutil::resolve_within(&canonical, &directory) {
            Ok(resolved) => match fs::metadata(&resolved) {
                Ok(metadata) if !metadata.is_dir() => {
                    return Err(DocumentError::InvalidName {
                        reason: format!(
                            "document directory is not a directory: {}",
                            requested.display()
                        ),
                    });
                }
                Ok(_) => {}
                Err(error) if error.kind() == ErrorKind::NotFound => {}
                Err(error) => return Err(map_io(error, &resolved)),
            },
            Err(error) => return Err(map_unsafe(error, &requested)),
        }

        Ok(Self {
            root: canonical,
            directory,
            kind,
        })
    }

    /// Opens a drawing service using the default `drawings/` directory.
    pub fn for_drawings(root: impl AsRef<Path>) -> Result<Self, DocumentError> {
        Self::new(root, DRAWINGS_DIR, DocumentKind::Drawing)
    }

    /// Opens a canvas service using the default `canvases/` directory.
    pub fn for_canvases(root: impl AsRef<Path>) -> Result<Self, DocumentError> {
        Self::new(root, CANVASES_DIR, DocumentKind::Canvas)
    }

    /// Alias for [`FileDocumentService::for_drawings`].
    pub fn drawings(root: impl AsRef<Path>) -> Result<Self, DocumentError> {
        Self::for_drawings(root)
    }

    /// Alias for [`FileDocumentService::for_canvases`].
    pub fn canvases(root: impl AsRef<Path>) -> Result<Self, DocumentError> {
        Self::for_canvases(root)
    }

    /// Alias for [`FileDocumentService::for_drawings`].
    pub fn new_drawings(root: impl AsRef<Path>) -> Result<Self, DocumentError> {
        Self::for_drawings(root)
    }

    /// Alias for [`FileDocumentService::for_canvases`].
    pub fn new_canvases(root: impl AsRef<Path>) -> Result<Self, DocumentError> {
        Self::for_canvases(root)
    }

    /// Alias for [`FileDocumentService::for_kind`].
    pub fn with_kind(root: impl AsRef<Path>, kind: DocumentKind) -> Result<Self, DocumentError> {
        Self::for_kind(root, kind)
    }

    /// Opens a service using the kind's default directory.
    pub fn for_kind(root: impl AsRef<Path>, kind: DocumentKind) -> Result<Self, DocumentError> {
        Self::new(root, kind.directory(), kind)
    }

    /// Canonical vault root.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Normalized vault-relative content directory.
    pub fn directory(&self) -> &str {
        &self.directory
    }

    /// Document format handled by this service.
    pub fn kind(&self) -> DocumentKind {
        self.kind
    }

    /// Creates a document with the format's default content.
    pub fn create_document(&self, title: &str) -> Result<FileDocument, DocumentError> {
        self.create_document_with_content(title, self.kind.default_content())
    }

    /// Creates a document in an optional vault-relative folder with default content.
    pub fn create_document_in_folder(
        &self,
        folder: Option<&str>,
        title: &str,
    ) -> Result<FileDocument, DocumentError> {
        self.create_document_with_content_in_folder(folder, title, self.kind.default_content())
    }

    /// Creates a document with explicit content.
    ///
    /// Content must be valid JSON and fit within [`MAX_DOCUMENT_BYTES`].
    /// Duplicate titles receive `-2`, `-3`, ... suffixes.
    pub fn create_document_with_content(
        &self,
        title: &str,
        content: &str,
    ) -> Result<FileDocument, DocumentError> {
        self.create_document_with_content_in_folder(None, title, content)
    }

    /// Creates a document in an optional folder with explicit content.
    pub fn create_document_with_content_in_folder(
        &self,
        folder: Option<&str>,
        title: &str,
        content: &str,
    ) -> Result<FileDocument, DocumentError> {
        let title = validate_title(title)?;
        validate_content(content)?;
        let slug = slugify(title);
        let folder_relative = match folder {
            Some(value) if !value.trim().is_empty() => self.normalize_folder_path(value)?,
            _ => self.directory.clone(),
        };

        let mut counter = 1usize;
        let relative = loop {
            let filename = slug_filename(&slug, counter, self.kind);
            let candidate = format!("{}/{}", folder_relative, filename);
            if !self.path_exists(&candidate)? {
                break candidate;
            }
            counter += 1;
            if counter > 1_000_000 {
                return Err(DocumentError::InvalidName {
                    reason: "could not find a free document name".to_owned(),
                });
            }
        };

        let path = self.write_target(&relative)?;
        fsutil::atomic_write(&path, content.as_bytes()).map_err(|error| map_io(error, &path))?;
        let metadata = fs::metadata(&path).map_err(|error| map_io(error, &path))?;
        let title = self
            .kind
            .title_from_file_name(file_name_of(&relative))
            .unwrap_or_else(|| slug.clone());

        Ok(FileDocument {
            path: relative,
            title,
            content: content.to_owned(),
            hash: hash_content(content),
            mtime: modified_millis(&metadata),
        })
    }

    /// Atomically moves a drawing or canvas document inside its service
    /// directory.
    ///
    /// The source must exist, the target must use this service's full
    /// extension, and existing targets are never overwritten. Returns the
    /// document with refreshed title/hash/mtime metadata.
    pub fn rename_document(
        &self,
        old_path: &str,
        new_path: &str,
    ) -> Result<FileDocument, DocumentError> {
        let (_, _, source) = self.existing_document(old_path)?;
        let new_relative = self.normalize_document_path(new_path)?;
        let target = self.root.join(&new_relative);

        match fs::symlink_metadata(&target) {
            Ok(_) => {
                return Err(DocumentError::InvalidName {
                    reason: format!("target already exists: {new_relative}"),
                });
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(error, &target)),
        }

        let destination = self.write_target(&new_relative)?;
        fs::rename(&source, &destination).map_err(|error| map_io(error, &source))?;

        let bytes = fs::read(&destination).map_err(|error| map_io(error, &destination))?;
        let content = String::from_utf8(bytes).map_err(|error| DocumentError::InvalidContent {
            reason: format!("document is not valid UTF-8: {error}"),
        })?;
        let metadata = fs::metadata(&destination).map_err(|error| map_io(error, &destination))?;
        let title = self
            .kind
            .title_from_file_name(file_name_of(&new_relative))
            .unwrap_or_else(|| file_name_of(&new_relative).to_owned());

        Ok(FileDocument {
            path: new_relative,
            title,
            hash: hash_content(&content),
            content,
            mtime: modified_millis(&metadata),
        })
    }

    /// Reads a document by vault-relative path or bare file name.
    pub fn read_document(&self, path: &str) -> Result<FileDocument, DocumentError> {
        let (relative, _, resolved) = self.existing_document(path)?;
        let metadata = fs::metadata(&resolved).map_err(|error| map_io(error, &resolved))?;
        if metadata.len() > MAX_DOCUMENT_BYTES as u64 {
            return Err(DocumentError::InvalidContent {
                reason: format!("document exceeds the {} byte limit", MAX_DOCUMENT_BYTES),
            });
        }

        let bytes = fs::read(&resolved).map_err(|error| map_io(error, &resolved))?;
        if bytes.len() > MAX_DOCUMENT_BYTES {
            return Err(DocumentError::InvalidContent {
                reason: format!("document exceeds the {} byte limit", MAX_DOCUMENT_BYTES),
            });
        }
        let content = String::from_utf8(bytes).map_err(|error| DocumentError::InvalidContent {
            reason: format!("document is not valid UTF-8: {error}"),
        })?;
        let title = self
            .kind
            .title_from_file_name(file_name_of(&relative))
            .unwrap_or_else(|| file_name_of(&relative).to_owned());

        Ok(FileDocument {
            path: relative,
            title,
            hash: hash_content(&content),
            content,
            mtime: modified_millis(&metadata),
        })
    }

    /// Saves a document, optionally requiring the current mtime.
    ///
    /// When `expected_mtime` is present and the file changed since it was read,
    /// [`DocumentError::ContentConflict`] is returned and nothing is written.
    /// Content must be valid JSON and fit within [`MAX_DOCUMENT_BYTES`].
    pub fn save_document(
        &self,
        path: &str,
        content: &str,
        expected_mtime: Option<i64>,
    ) -> Result<SaveDocumentResult, DocumentError> {
        let relative = self.normalize_document_path(path)?;
        validate_content(content)?;

        let requested = self.root.join(&relative);
        let exists = match fs::symlink_metadata(&requested) {
            Ok(_) => true,
            Err(error) if error.kind() == ErrorKind::NotFound => false,
            Err(error) => return Err(map_io(error, &requested)),
        };

        let target = if exists {
            let (_, _, existing_path) = self.existing_document(&relative)?;
            let metadata =
                fs::metadata(&existing_path).map_err(|error| map_io(error, &existing_path))?;
            let current = modified_millis(&metadata);
            if let Some(expected) = expected_mtime {
                if expected != current {
                    return Err(DocumentError::ContentConflict {
                        path: PathBuf::from(&relative),
                        expected,
                        actual: current,
                    });
                }
            }
            existing_path
        } else {
            if expected_mtime.is_some() {
                return Err(DocumentError::PathNotFound {
                    path: PathBuf::from(&relative),
                });
            }
            self.write_target(&relative)?
        };

        fsutil::atomic_write(&target, content.as_bytes())
            .map_err(|error| map_io(error, &target))?;
        let metadata = fs::metadata(&target).map_err(|error| map_io(error, &target))?;

        Ok(SaveDocumentResult {
            path: relative,
            hash: hash_content(content),
            mtime: modified_millis(&metadata),
            created: !exists,
        })
    }

    /// Moves a document into `.trash/<timestamp>/<original-path>`.
    pub fn delete_document(&self, path: &str) -> Result<DeleteDocumentResult, DocumentError> {
        let (relative, requested, _) = self.existing_document(path)?;
        let stamp = OffsetDateTime::now_utc()
            .format(TRASH_TIMESTAMP_FORMAT)
            .expect("the built-in trash timestamp format is valid");

        let mut counter = 1usize;
        let trash_path = loop {
            let directory = if counter == 1 {
                format!("{DOCUMENT_TRASH_DIR}/{stamp}")
            } else {
                format!("{DOCUMENT_TRASH_DIR}/{stamp}-{counter}")
            };
            let candidate = format!("{directory}/{relative}");
            if !self.path_exists(&candidate)? {
                break candidate;
            }
            counter += 1;
            if counter > 1_000_000 {
                return Err(DocumentError::InvalidName {
                    reason: "could not find a free trash path".to_owned(),
                });
            }
        };

        let destination = self.write_target(&trash_path)?;
        fs::rename(&requested, &destination).map_err(|error| map_io(error, &requested))?;

        Ok(DeleteDocumentResult {
            path: relative,
            trash_path,
        })
    }

    /// Lists all documents below the service directory, newest first.
    ///
    /// Hidden directories (including `.trash/` and `.sourisboard/`), symbolic
    /// links, and files with another extension are skipped.
    pub fn list_documents(&self) -> Result<Vec<FileSummary>, DocumentError> {
        let requested = self.root.join(&self.directory);
        let directory = match fsutil::resolve_within(&self.root, &self.directory) {
            Ok(resolved) => resolved,
            Err(error) => return Err(map_unsafe(error, &requested)),
        };
        match fs::metadata(&directory) {
            Ok(metadata) if !metadata.is_dir() => {
                return Err(DocumentError::InvalidName {
                    reason: format!(
                        "document directory is not a directory: {}",
                        requested.display()
                    ),
                });
            }
            Ok(_) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(map_io(error, &directory)),
        }

        let mut documents = Vec::new();
        let walker = WalkDir::new(&directory)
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
                    .unwrap_or_else(|| directory.clone());
                DocumentError::Io {
                    path,
                    source: io::Error::other(error),
                }
            })?;
            if !entry.file_type().is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy();
            let Some(title) = self.kind.title_from_file_name(&file_name) else {
                continue;
            };
            let relative_inside =
                entry
                    .path()
                    .strip_prefix(&directory)
                    .map_err(|_| DocumentError::InvalidName {
                        reason: format!(
                            "path is outside the document directory: {}",
                            entry.path().display()
                        ),
                    })?;
            let relative = join_relative(&self.directory, &slash_path(relative_inside));
            let metadata =
                fs::metadata(entry.path()).map_err(|error| map_io(error, entry.path()))?;

            documents.push(FileSummary {
                path: relative,
                title,
                hash: hash_file(entry.path())?,
                mtime: modified_millis(&metadata),
            });
        }

        documents.sort_by(|left, right| {
            right
                .mtime
                .cmp(&left.mtime)
                .then_with(|| left.path.cmp(&right.path))
        });
        Ok(documents)
    }

    /// Concise alias for [`FileDocumentService::create_document`].
    pub fn create(&self, title: &str) -> Result<FileDocument, DocumentError> {
        self.create_document(title)
    }

    /// Concise alias for [`FileDocumentService::read_document`].
    pub fn read(&self, path: &str) -> Result<FileDocument, DocumentError> {
        self.read_document(path)
    }

    /// Concise alias for [`FileDocumentService::save_document`].
    pub fn save(
        &self,
        path: &str,
        content: &str,
        expected_mtime: Option<i64>,
    ) -> Result<SaveDocumentResult, DocumentError> {
        self.save_document(path, content, expected_mtime)
    }

    /// Concise alias for [`FileDocumentService::list_documents`].
    pub fn list(&self) -> Result<Vec<FileSummary>, DocumentError> {
        self.list_documents()
    }

    /// Concise alias for [`FileDocumentService::delete_document`].
    pub fn delete(&self, path: &str) -> Result<DeleteDocumentResult, DocumentError> {
        self.delete_document(path)
    }

    /// Creates a subfolder below this service's directory.
    pub fn create_folder(&self, folder: Option<&str>) -> Result<String, DocumentError> {
        let relative = match folder {
            Some(value) if !value.trim().is_empty() => self.normalize_folder_path(value)?,
            _ => self.directory.clone(),
        };
        let requested = self.root.join(&relative);
        let resolved = fsutil::resolve_within(&self.root, &relative)
            .map_err(|error| map_unsafe(error, &requested))?;
        fsutil::ensure_dir(&resolved).map_err(|error| map_io(error, &resolved))?;
        Ok(relative)
    }

    /// Lists every subfolder below this service's directory, including empty ones.
    pub fn list_folders(&self) -> Result<Vec<String>, DocumentError> {
        let requested = self.root.join(&self.directory);
        let directory = match fsutil::resolve_within(&self.root, &self.directory) {
            Ok(resolved) => resolved,
            Err(error) => return Err(map_unsafe(error, &requested)),
        };
        match fs::metadata(&directory) {
            Ok(metadata) if !metadata.is_dir() => {
                return Err(DocumentError::InvalidName {
                    reason: format!(
                        "document directory is not a directory: {}",
                        requested.display()
                    ),
                });
            }
            Ok(_) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(map_io(error, &directory)),
        }

        let mut folders = Vec::new();
        let walker = WalkDir::new(&directory)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| {
                if entry.depth() == 0 {
                    return true;
                }
                if !entry.file_type().is_dir() {
                    return false;
                }
                let name = entry.file_name().to_string_lossy();
                !name.starts_with('.')
            });

        for entry in walker {
            let entry = entry.map_err(|error| {
                let path = error
                    .path()
                    .map(Path::to_path_buf)
                    .unwrap_or_else(|| directory.clone());
                DocumentError::Io {
                    path,
                    source: io::Error::other(error),
                }
            })?;
            if entry.depth() == 0 || !entry.file_type().is_dir() {
                continue;
            }
            let rel =
                entry
                    .path()
                    .strip_prefix(&self.root)
                    .map_err(|_| DocumentError::InvalidName {
                        reason: "folder escaped vault root".to_owned(),
                    })?;
            let normalized = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            folders.push(normalized);
        }

        folders.sort();
        Ok(folders)
    }

    /// Atomically moves a subfolder subtree to a new location below this service's directory.
    /// Returns `(old_doc_path, new_doc_path)` pairs for every moved document.
    pub fn rename_folder(
        &self,
        old_folder: &str,
        new_folder: &str,
    ) -> Result<Vec<(String, String)>, DocumentError> {
        let old_relative = self.normalize_folder_path(old_folder)?;
        let new_relative = self.normalize_folder_path(new_folder)?;
        if old_relative == new_relative {
            return Ok(Vec::new());
        }
        if new_relative.starts_with(&format!("{old_relative}/")) {
            return Err(DocumentError::InvalidName {
                reason: format!("cannot move a folder into itself: {new_relative}"),
            });
        }

        let source_req = self.root.join(&old_relative);
        fs::symlink_metadata(&source_req).map_err(|error| map_io(error, &source_req))?;
        let source = fsutil::resolve_within(&self.root, &old_relative)
            .map_err(|error| map_unsafe(error, &source_req))?;
        let source_meta = fs::metadata(&source).map_err(|error| map_io(error, &source))?;
        if !source_meta.is_dir() {
            return Err(DocumentError::PathNotFound { path: source_req });
        }

        let target = self.root.join(&new_relative);
        match fs::symlink_metadata(&target) {
            Ok(_) => {
                return Err(DocumentError::InvalidName {
                    reason: format!("target already exists: {new_relative}"),
                });
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(error, &target)),
        }

        let affected: Vec<String> = self
            .list_documents()?
            .into_iter()
            .filter(|doc| doc.path.starts_with(&format!("{old_relative}/")))
            .map(|doc| doc.path)
            .collect();

        let destination = self.write_target(&new_relative)?;
        if let Some(parent) = destination.parent() {
            fsutil::ensure_dir(parent).map_err(|error| map_io(error, parent))?;
        }
        fs::rename(&source, &destination).map_err(|error| map_io(error, &source))?;

        let mut renamed = Vec::with_capacity(affected.len());
        let old_prefix = format!("{old_relative}/");
        for old_doc in affected {
            let next_path = {
                let suffix = old_doc.strip_prefix(&old_prefix).ok_or_else(|| {
                    DocumentError::InvalidName {
                        reason: format!("path is outside the renamed folder: {old_doc}"),
                    }
                })?;
                format!("{new_relative}/{suffix}")
            };
            renamed.push((old_doc, next_path));
        }
        Ok(renamed)
    }

    /// Moves a subfolder subtree into `.trash/<timestamp>/<original-folder>`.
    pub fn delete_folder(&self, folder: &str) -> Result<(), DocumentError> {
        let relative = self.normalize_folder_path(folder)?;
        let requested = self.root.join(&relative);
        fs::symlink_metadata(&requested).map_err(|error| map_io(error, &requested))?;
        let resolved = fsutil::resolve_within(&self.root, &relative)
            .map_err(|error| map_unsafe(error, &requested))?;
        let metadata = fs::metadata(&resolved).map_err(|error| map_io(error, &resolved))?;
        if !metadata.is_dir() {
            return Err(DocumentError::PathNotFound { path: requested });
        }

        let timestamp = OffsetDateTime::now_utc()
            .format(TRASH_TIMESTAMP_FORMAT)
            .expect("the built-in trash timestamp format is valid");
        let mut counter = 0usize;
        let trash_path = loop {
            let suffix = if counter == 0 {
                relative.clone()
            } else {
                format!("{relative}-{counter}")
            };
            let candidate = format!(".trash/{timestamp}/{suffix}");
            if !self.path_exists(&candidate)? {
                break candidate;
            }
            counter += 1;
            if counter > 1_000_000 {
                return Err(DocumentError::InvalidName {
                    reason: "could not find a free trash path".to_owned(),
                });
            }
        };

        let destination = self.write_target(&trash_path)?;
        fs::rename(&resolved, &destination).map_err(|error| map_io(error, &resolved))?;
        Ok(())
    }

    fn normalize_folder_path(&self, input: &str) -> Result<String, DocumentError> {
        let normalized = normalize_relative_path(input)?;
        if normalized == self.directory {
            return Err(DocumentError::InvalidName {
                reason: "cannot target the root document directory directly".to_owned(),
            });
        }
        let dir_prefix = format!("{}/", self.directory);
        let relative = if normalized.starts_with(&dir_prefix) {
            normalized
        } else {
            format!("{}/{}", self.directory, normalized)
        };
        Ok(relative)
    }

    fn path_exists(&self, relative: &str) -> Result<bool, DocumentError> {
        let path = self.root.join(relative);
        match fs::symlink_metadata(&path) {
            Ok(_) => Ok(true),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(false),
            Err(error) => Err(map_io(error, &path)),
        }
    }

    fn normalize_document_path(&self, input: &str) -> Result<String, DocumentError> {
        let normalized = normalize_relative_path(input)?;
        let relative = if normalized.contains('/') {
            normalized
        } else {
            format!("{}/{}", self.directory, normalized)
        };

        let Some(inside) = relative.strip_prefix(&self.directory) else {
            return Err(DocumentError::InvalidName {
                reason: format!("path is outside the {} directory: {input}", self.directory),
            });
        };
        let Some(inside) = inside.strip_prefix('/') else {
            return Err(DocumentError::InvalidName {
                reason: format!("path is outside the {} directory: {input}", self.directory),
            });
        };
        if inside.is_empty() {
            return Err(DocumentError::InvalidName {
                reason: "path does not name a document".to_owned(),
            });
        }
        if !self.kind.matches_path(inside) {
            return Err(DocumentError::InvalidName {
                reason: format!(
                    "documents in {} must use the {} extension: {input}",
                    self.directory,
                    self.kind.suffix()
                ),
            });
        }

        Ok(relative)
    }

    fn existing_document(&self, input: &str) -> Result<(String, PathBuf, PathBuf), DocumentError> {
        let relative = self.normalize_document_path(input)?;
        let requested = self.root.join(&relative);
        fs::symlink_metadata(&requested).map_err(|error| map_io(error, &requested))?;
        let resolved = fsutil::resolve_within(&self.root, &relative)
            .map_err(|error| map_unsafe(error, &requested))?;
        let metadata = fs::metadata(&resolved).map_err(|error| map_io(error, &resolved))?;
        if !metadata.is_file() {
            return Err(DocumentError::PathNotFound { path: requested });
        }
        Ok((relative, requested, resolved))
    }

    fn write_target(&self, relative: &str) -> Result<PathBuf, DocumentError> {
        let requested = self.root.join(relative);
        let resolved = fsutil::resolve_within(&self.root, relative)
            .map_err(|error| map_unsafe(error, &requested))?;
        let parent = resolved
            .parent()
            .ok_or_else(|| DocumentError::InvalidName {
                reason: format!("path has no parent directory: {}", requested.display()),
            })?;
        fs::create_dir_all(parent).map_err(|error| map_io(error, parent))?;
        let canonical_parent = fs::canonicalize(parent).map_err(|error| map_io(error, parent))?;
        if !canonical_parent.starts_with(&self.root) {
            return Err(DocumentError::InvalidName {
                reason: format!("path escapes the vault root: {relative}"),
            });
        }

        let resolved = fsutil::resolve_within(&self.root, relative)
            .map_err(|error| map_unsafe(error, &requested))?;
        match fs::symlink_metadata(&resolved) {
            Ok(metadata) if metadata.is_dir() => Err(DocumentError::InvalidName {
                reason: format!("path is a directory: {relative}"),
            }),
            Ok(_) => Ok(resolved),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(resolved),
            Err(error) => Err(map_io(error, &resolved)),
        }
    }
}

fn validate_title(title: &str) -> Result<&str, DocumentError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(DocumentError::InvalidName {
            reason: "document title cannot be empty".to_owned(),
        });
    }
    if title.contains(['\0', '\n', '\r']) {
        return Err(DocumentError::InvalidName {
            reason: "document title cannot contain control characters".to_owned(),
        });
    }
    Ok(title)
}

fn validate_content(content: &str) -> Result<(), DocumentError> {
    if content.len() > MAX_DOCUMENT_BYTES {
        return Err(DocumentError::InvalidContent {
            reason: format!("document exceeds the {} byte limit", MAX_DOCUMENT_BYTES),
        });
    }
    serde_json::from_str::<serde_json::Value>(content)
        .map(|_| ())
        .map_err(|error| DocumentError::InvalidContent {
            reason: format!("document is not valid JSON: {error}"),
        })
}

fn slug_filename(slug: &str, counter: usize, kind: DocumentKind) -> String {
    let suffix = if counter <= 1 {
        String::new()
    } else {
        format!("-{counter}")
    };
    let max_base = MAX_SLUG_LEN.saturating_sub(suffix.chars().count());
    let mut base: String = slug.chars().take(max_base).collect();
    while base.ends_with(['-', '.', '_']) {
        base.pop();
    }
    if base.is_empty() {
        base.push_str("untitled");
    }
    kind.file_name(&format!("{base}{suffix}"))
}

fn normalize_relative_path(input: &str) -> Result<String, DocumentError> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(DocumentError::InvalidName {
            reason: "path cannot be empty".to_owned(),
        });
    }
    if trimmed != input {
        return Err(DocumentError::InvalidName {
            reason: "paths cannot have leading or trailing whitespace".to_owned(),
        });
    }
    if input.contains('\0') {
        return Err(DocumentError::InvalidName {
            reason: "path cannot contain NUL bytes".to_owned(),
        });
    }

    let normalized = input.replace('\\', "/");
    if normalized.starts_with('/')
        || normalized.starts_with("//")
        || Path::new(&normalized).is_absolute()
        || is_windows_drive_path(&normalized)
    {
        return Err(DocumentError::InvalidName {
            reason: format!("absolute paths are not allowed: {input}"),
        });
    }

    let mut parts = Vec::new();
    for part in normalized.split('/') {
        if part.is_empty() {
            return Err(DocumentError::InvalidName {
                reason: format!("path contains an empty segment: {input}"),
            });
        }
        if part == "." {
            continue;
        }
        if part == ".." {
            return Err(DocumentError::InvalidName {
                reason: format!("parent traversal is not allowed: {input}"),
            });
        }
        if part.contains(':') {
            return Err(DocumentError::InvalidName {
                reason: format!("path contains a colon: {input}"),
            });
        }
        if part.ends_with(' ')
            || part.ends_with('.')
            || part.split('.').any(|piece| piece.ends_with(' '))
        {
            return Err(DocumentError::InvalidName {
                reason: format!("path segment has a trailing dot or space: {input}"),
            });
        }
        parts.push(part);
    }

    if parts.is_empty() {
        return Err(DocumentError::InvalidName {
            reason: "path cannot be empty".to_owned(),
        });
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

fn slash_path(path: &Path) -> String {
    path.components()
        .map(|component| component.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

fn file_name_of(relative: &str) -> &str {
    relative.rsplit('/').next().unwrap_or(relative)
}

pub(super) fn hash_content(content: &str) -> String {
    blake3::hash(content.as_bytes()).to_hex().to_string()
}

fn hash_file(path: &Path) -> Result<String, DocumentError> {
    let mut file = fs::File::open(path).map_err(|error| map_io(error, path))?;
    let mut hasher = blake3::Hasher::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| map_io(error, path))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}

fn modified_millis(metadata: &fs::Metadata) -> i64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn map_io(error: io::Error, path: &Path) -> DocumentError {
    match error.kind() {
        ErrorKind::PermissionDenied => DocumentError::PermissionDenied {
            path: path.to_path_buf(),
        },
        ErrorKind::NotFound => DocumentError::PathNotFound {
            path: path.to_path_buf(),
        },
        _ => DocumentError::Io {
            path: path.to_path_buf(),
            source: error,
        },
    }
}

fn map_unsafe(error: io::Error, path: &Path) -> DocumentError {
    match error.kind() {
        ErrorKind::NotFound => DocumentError::PathNotFound {
            path: path.to_path_buf(),
        },
        ErrorKind::InvalidInput | ErrorKind::PermissionDenied => DocumentError::InvalidName {
            reason: format!("unsafe document path {}: {error}", path.display()),
        },
        _ => DocumentError::Io {
            path: path.to_path_buf(),
            source: error,
        },
    }
}

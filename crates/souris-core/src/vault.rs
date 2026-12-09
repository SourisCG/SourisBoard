//! Vault discovery, creation, and relocation.
//!
//! A vault is a regular directory containing `.sourisboard/vault.json`. The
//! marker is the only source of truth for a vault's identity, which makes the
//! directory safe to move or copy outside of SourisBoard.

use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;
use walkdir::WalkDir;

use crate::fsutil;

/// Directory that stores SourisBoard metadata inside a vault.
pub const MARKER_DIR: &str = ".sourisboard";
/// File name of the vault marker.
pub const MARKER_FILE: &str = "vault.json";
/// Vault-relative marker path, useful for display and Git ignore files.
pub const MARKER_RELATIVE_PATH: &str = ".sourisboard/vault.json";
/// Alias for [`MARKER_RELATIVE_PATH`].
pub const MARKER_PATH: &str = MARKER_RELATIVE_PATH;
/// Current on-disk marker format version.
pub const FORMAT_VERSION: u32 = 1;
/// Maximum accepted vault name length, measured in Unicode scalar values.
pub const MAX_NAME_LEN: usize = 120;
/// User content directories created inside a new vault.
pub const CONTENT_DIRS: [&str; 4] = ["notes", "drawings", "canvases", "assets"];

#[cfg(unix)]
const LINUX_EXDEV: i32 = 18;
#[cfg(windows)]
const WINDOWS_NOT_SAME_DEVICE: i32 = 17;

/// Contents of `.sourisboard/vault.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultMarker {
    /// Stable vault identity. Generated as a UUID v4 on creation.
    pub id: String,
    /// Human-readable vault name.
    pub name: String,
    /// On-disk format version.
    pub format_version: u32,
}

impl VaultMarker {
    /// Creates a marker for a new vault with a fresh UUID v4 identity.
    pub fn new(name: impl Into<String>) -> Result<Self, VaultError> {
        let name = normalize_name(&name.into())?;
        Ok(Self {
            id: Uuid::new_v4().to_string(),
            name,
            format_version: FORMAT_VERSION,
        })
    }

    /// Validates all marker invariants.
    pub fn validate(&self) -> Result<(), VaultError> {
        validate_marker(self)
    }
}

/// Error type for vault operations.
#[derive(Debug, thiserror::Error)]
pub enum VaultError {
    /// A vault already exists at the requested location, or a move target is
    /// not empty.
    #[error("vault already exists at {path}")]
    VaultExists {
        /// Offending path.
        path: PathBuf,
    },
    /// No vault marker was found.
    #[error("vault not found at {path}")]
    VaultNotFound {
        /// Directory that was inspected.
        path: PathBuf,
    },
    /// A marker exists but is malformed or unsupported.
    #[error("invalid vault: {reason}")]
    InvalidVault {
        /// Human-readable explanation.
        reason: String,
    },
    /// The operating system denied access.
    #[error("permission denied: {path}")]
    PermissionDenied {
        /// Path that could not be accessed.
        path: PathBuf,
    },
    /// A required path does not exist.
    #[error("path not found: {path}")]
    PathNotFound {
        /// Missing path.
        path: PathBuf,
    },
    /// The supplied vault name is not acceptable.
    #[error("invalid vault name: {reason}")]
    InvalidName {
        /// Human-readable explanation.
        reason: String,
    },
    /// Any other I/O failure.
    #[error("I/O error: {0}")]
    Io(#[from] io::Error),
}

impl VaultError {
    /// Stable machine-readable error code, suitable for the Tauri boundary.
    pub fn code(&self) -> &'static str {
        match self {
            Self::VaultExists { .. } => "vault_exists",
            Self::VaultNotFound { .. } => "vault_not_found",
            Self::InvalidVault { .. } => "invalid_vault",
            Self::PermissionDenied { .. } => "permission_denied",
            Self::PathNotFound { .. } => "path_not_found",
            Self::InvalidName { .. } => "invalid_name",
            Self::Io(_) => "io_error",
        }
    }
}

/// A detected, validated vault.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Vault {
    root: PathBuf,
    marker: VaultMarker,
}

impl Vault {
    /// Creates a new vault at `root`, including the marker and content dirs.
    ///
    /// The target directory may already exist and contain unrelated files
    /// (for example a Git checkout); only an existing vault marker is
    /// rejected.
    pub fn create(root: impl AsRef<Path>, name: &str) -> Result<Self, VaultError> {
        let root = root.as_ref().to_path_buf();
        let marker = VaultMarker::new(name)?;
        match fs::metadata(&root) {
            Ok(metadata) if !metadata.is_dir() => {
                return Err(VaultError::InvalidVault {
                    reason: format!("vault root is not a directory: {}", root.display()),
                });
            }
            Ok(_) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(error, &root)),
        }

        let marker_file = marker_path(&root);
        match fs::symlink_metadata(&marker_file) {
            Ok(_) => return Err(VaultError::VaultExists { path: marker_file }),
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(error, &marker_file)),
        }

        fsutil::ensure_dir(&root).map_err(|error| map_io(error, &root))?;
        let marker_dir = root.join(MARKER_DIR);
        fsutil::ensure_dir(&marker_dir).map_err(|error| map_io(error, &marker_dir))?;
        for dir in CONTENT_DIRS {
            let path = root.join(dir);
            fsutil::ensure_dir(&path).map_err(|error| map_io(error, &path))?;
        }
        write_marker(&root, &marker)?;

        Ok(Self { root, marker })
    }

    /// Opens and validates an existing vault.
    pub fn open(root: impl AsRef<Path>) -> Result<Self, VaultError> {
        let root = root.as_ref().to_path_buf();

        let root_metadata = match fs::metadata(&root) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(VaultError::PathNotFound { path: root });
            }
            Err(error) => return Err(map_io(error, &root)),
        };
        if !root_metadata.is_dir() {
            return Err(VaultError::InvalidVault {
                reason: format!("vault root is not a directory: {}", root.display()),
            });
        }

        let marker_file = marker_path(&root);
        let marker_metadata = match fs::metadata(&marker_file) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(VaultError::VaultNotFound { path: root });
            }
            Err(error) => return Err(map_io(error, &marker_file)),
        };
        if !marker_metadata.is_file() {
            return Err(VaultError::InvalidVault {
                reason: format!("vault marker is not a file: {}", marker_file.display()),
            });
        }

        let raw = fsutil::read_to_string(&marker_file).map_err(|error| {
            if error.kind() == ErrorKind::NotFound {
                VaultError::VaultNotFound { path: root.clone() }
            } else {
                map_io(error, &marker_file)
            }
        })?;
        let marker: VaultMarker =
            serde_json::from_str(&raw).map_err(|error| VaultError::InvalidVault {
                reason: format!("failed to parse vault marker: {error}"),
            })?;
        marker.validate()?;

        Ok(Self { root, marker })
    }

    /// Returns the vault at `root` if it exists and is valid.
    pub fn detect(root: impl AsRef<Path>) -> Option<Self> {
        Self::open(root).ok()
    }

    /// Cheaply checks whether a directory contains a vault marker.
    ///
    /// This intentionally does not parse the marker; use [`Vault::open`] for a
    /// validated vault.
    pub fn is_vault(root: impl AsRef<Path>) -> bool {
        let root = root.as_ref();
        root.is_dir() && marker_path(root).is_file()
    }

    /// Path to the vault root as it was supplied to [`Vault::create`] or
    /// [`Vault::open`].
    pub fn path(&self) -> &Path {
        &self.root
    }

    /// Alias for [`Vault::path`].
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Human-readable vault name.
    pub fn name(&self) -> &str {
        &self.marker.name
    }

    /// Stable vault identity.
    pub fn id(&self) -> &str {
        &self.marker.id
    }

    /// Parsed marker contents.
    pub fn marker(&self) -> &VaultMarker {
        &self.marker
    }

    /// Absolute path to this vault's marker file.
    pub fn marker_path(&self) -> PathBuf {
        marker_path(&self.root)
    }

    /// Paths of the user content directories. Directories are created by
    /// [`Vault::create`] but not necessarily by [`Vault::open`].
    pub fn content_dirs(&self) -> Vec<PathBuf> {
        CONTENT_DIRS.iter().map(|dir| self.root.join(dir)).collect()
    }

    /// Moves the vault to `new_root` and returns the relocated vault.
    ///
    /// A missing destination is created by the move. An existing destination
    /// is accepted only when it is an empty directory. Cross-filesystem moves
    /// fall back to a verified recursive copy followed by deletion of the
    /// source. The marker — and therefore the vault id — is never rewritten.
    pub fn move_to(mut self, new_root: impl AsRef<Path>) -> Result<Self, VaultError> {
        let source = self.root.clone();
        let destination = new_root.as_ref().to_path_buf();

        if paths_same(&source, &destination) {
            return Err(VaultError::InvalidVault {
                reason: "source and destination are the same directory".to_owned(),
            });
        }
        if is_strictly_inside(&destination, &source) {
            return Err(VaultError::InvalidVault {
                reason: "cannot move a vault into itself".to_owned(),
            });
        }

        prepare_destination(&destination)?;

        if let Some(parent) = destination.parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                return Err(VaultError::PathNotFound {
                    path: parent.to_path_buf(),
                });
            }
        }

        match fs::rename(&source, &destination) {
            Ok(()) => {}
            Err(error) if is_cross_device(&error) => {
                copy_tree(&source, &destination).map_err(|error| map_io(error, &destination))?;
                if let Err(error) = verify_tree(&source, &destination) {
                    let _ = fs::remove_dir_all(&destination);
                    return Err(map_io(error, &destination));
                }
                fs::remove_dir_all(&source).map_err(|error| map_io(error, &source))?;
            }
            Err(error) => return Err(map_io(error, &source)),
        }

        let relocated = Self::open(&destination)?;
        if relocated.id() != self.id() {
            return Err(VaultError::InvalidVault {
                reason: "vault marker id changed during move".to_owned(),
            });
        }

        self.root = destination;
        self.marker = relocated.marker;
        Ok(self)
    }
}

/// Returns the marker path for a vault root.
pub fn marker_path(root: impl AsRef<Path>) -> PathBuf {
    root.as_ref().join(MARKER_DIR).join(MARKER_FILE)
}

/// Validates a vault name.
///
/// Valid names are non-empty after trimming, at most [`MAX_NAME_LEN`]
/// characters, and contain neither path separators nor NUL bytes.
pub fn validate_name(name: &str) -> Result<(), VaultError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(VaultError::InvalidName {
            reason: "name cannot be empty".to_owned(),
        });
    }
    if trimmed.chars().count() > MAX_NAME_LEN {
        return Err(VaultError::InvalidName {
            reason: format!("name cannot exceed {MAX_NAME_LEN} characters"),
        });
    }
    if trimmed.contains(['/', '\\', '\0']) {
        return Err(VaultError::InvalidName {
            reason: "name cannot contain path separators or NUL bytes".to_owned(),
        });
    }
    Ok(())
}

/// Returns the platform default vault location.
///
/// Prefers `Documents/SourisBoard`, falls back to `~/SourisBoard`, and finally
/// to a relative `./SourisBoard` directory.
pub fn default_vault_path() -> PathBuf {
    dirs::document_dir()
        .or_else(dirs::home_dir)
        .map(|base| base.join("SourisBoard"))
        .unwrap_or_else(|| PathBuf::from("./SourisBoard"))
}

fn normalize_name(name: &str) -> Result<String, VaultError> {
    validate_name(name)?;
    Ok(name.trim().to_owned())
}

fn validate_marker(marker: &VaultMarker) -> Result<(), VaultError> {
    if marker.format_version != FORMAT_VERSION {
        return Err(VaultError::InvalidVault {
            reason: format!(
                "unsupported vault format version {} (expected {FORMAT_VERSION})",
                marker.format_version
            ),
        });
    }
    if marker.id.trim().is_empty() {
        return Err(VaultError::InvalidVault {
            reason: "vault id cannot be empty".to_owned(),
        });
    }
    if let Err(error) = validate_name(&marker.name) {
        return Err(VaultError::InvalidVault {
            reason: error.to_string(),
        });
    }
    if marker.name != marker.name.trim() {
        return Err(VaultError::InvalidVault {
            reason: "vault name cannot have leading or trailing whitespace".to_owned(),
        });
    }
    Ok(())
}

fn write_marker(root: &Path, marker: &VaultMarker) -> Result<(), VaultError> {
    let path = marker_path(root);
    let mut bytes =
        serde_json::to_vec_pretty(marker).map_err(|error| VaultError::InvalidVault {
            reason: format!("failed to serialize vault marker: {error}"),
        })?;
    bytes.push(b'\n');
    fsutil::atomic_write(&path, &bytes).map_err(|error| map_io(error, &path))
}

fn map_io(error: io::Error, path: &Path) -> VaultError {
    match error.kind() {
        ErrorKind::PermissionDenied => VaultError::PermissionDenied {
            path: path.to_path_buf(),
        },
        ErrorKind::NotFound => VaultError::PathNotFound {
            path: path.to_path_buf(),
        },
        _ => VaultError::Io(error),
    }
}

fn prepare_destination(destination: &Path) -> Result<(), VaultError> {
    let metadata = match fs::symlink_metadata(destination) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(map_io(error, destination)),
    };

    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(VaultError::VaultExists {
            path: destination.to_path_buf(),
        });
    }

    let mut entries = fs::read_dir(destination).map_err(|error| map_io(error, destination))?;
    if entries.next().is_some() {
        return Err(VaultError::VaultExists {
            path: destination.to_path_buf(),
        });
    }
    drop(entries);

    fs::remove_dir(destination).map_err(|error| map_io(error, destination))
}

fn paths_same(left: &Path, right: &Path) -> bool {
    if left == right {
        return true;
    }
    match (left.canonicalize(), right.canonicalize()) {
        (Ok(left), Ok(right)) => left == right,
        _ => false,
    }
}

fn is_strictly_inside(candidate: &Path, ancestor: &Path) -> bool {
    let candidate = comparable_path(candidate);
    let ancestor = comparable_path(ancestor);
    candidate != ancestor && candidate.starts_with(ancestor)
}

fn comparable_path(path: &Path) -> PathBuf {
    if let Ok(canonical) = path.canonicalize() {
        return canonical;
    }
    if path.is_absolute() {
        return path.to_path_buf();
    }
    std::env::current_dir()
        .map(|cwd| cwd.join(path))
        .unwrap_or_else(|_| path.to_path_buf())
}

fn is_cross_device(error: &io::Error) -> bool {
    if error.kind() == ErrorKind::CrossesDevices {
        return true;
    }
    #[cfg(unix)]
    if error.raw_os_error() == Some(LINUX_EXDEV) {
        return true;
    }
    #[cfg(windows)]
    if error.raw_os_error() == Some(WINDOWS_NOT_SAME_DEVICE) {
        return true;
    }
    false
}

fn copy_tree(source: &Path, destination: &Path) -> io::Result<()> {
    for entry in WalkDir::new(source).follow_links(false) {
        let entry = entry.map_err(io::Error::other)?;
        let relative = entry
            .path()
            .strip_prefix(source)
            .map_err(|error| io::Error::new(ErrorKind::InvalidData, error.to_string()))?;
        let target = destination.join(relative);
        let file_type = entry.file_type();

        if file_type.is_dir() {
            fs::create_dir_all(&target)?;
        } else if file_type.is_file() {
            let expected = entry.metadata()?.len();
            let copied = fs::copy(entry.path(), &target)?;
            if copied != expected {
                return Err(io::Error::new(
                    ErrorKind::InvalidData,
                    format!(
                        "incomplete copy for {}: copied {copied} of {expected} bytes",
                        entry.path().display()
                    ),
                ));
            }
        } else if file_type.is_symlink() {
            copy_symlink(entry.path(), &target)?;
        } else {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("unsupported file type: {}", entry.path().display()),
            ));
        }
    }
    Ok(())
}

fn verify_tree(source: &Path, destination: &Path) -> io::Result<()> {
    for entry in WalkDir::new(source).follow_links(false) {
        let entry = entry.map_err(io::Error::other)?;
        let relative = entry
            .path()
            .strip_prefix(source)
            .map_err(|error| io::Error::new(ErrorKind::InvalidData, error.to_string()))?;
        let target = destination.join(relative);
        let metadata = fs::symlink_metadata(&target)?;
        let file_type = entry.file_type();

        if file_type.is_dir() && !metadata.is_dir() {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("expected directory at {}", target.display()),
            ));
        }
        if file_type.is_file() {
            if !metadata.is_file() {
                return Err(io::Error::new(
                    ErrorKind::InvalidData,
                    format!("expected file at {}", target.display()),
                ));
            }
            let expected = entry.metadata()?.len();
            if metadata.len() != expected {
                return Err(io::Error::new(
                    ErrorKind::InvalidData,
                    format!(
                        "size mismatch at {}: expected {expected}, found {}",
                        target.display(),
                        metadata.len()
                    ),
                ));
            }
        }
        if file_type.is_symlink() && !metadata.file_type().is_symlink() {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("expected symlink at {}", target.display()),
            ));
        }
    }
    Ok(())
}

#[cfg(unix)]
fn copy_symlink(source: &Path, target: &Path) -> io::Result<()> {
    let link = fs::read_link(source)?;
    std::os::unix::fs::symlink(link, target)
}

#[cfg(windows)]
fn copy_symlink(source: &Path, target: &Path) -> io::Result<()> {
    let link = fs::read_link(source)?;
    if fs::metadata(source)?.is_dir() {
        std::os::windows::fs::symlink_dir(link, target)
    } else {
        std::os::windows::fs::symlink_file(link, target)
    }
}

#[cfg(not(any(unix, windows)))]
fn copy_symlink(source: &Path, _target: &Path) -> io::Result<()> {
    Err(io::Error::new(
        ErrorKind::Unsupported,
        format!("cannot copy symlink on this platform: {}", source.display()),
    ))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::*;

    #[test]
    fn copy_tree_reproduces_nested_files() {
        let source = tempdir().unwrap();
        let destination = tempdir().unwrap();
        fs::create_dir_all(source.path().join("notes/nested")).unwrap();
        fs::write(source.path().join("notes/a.md"), b"alpha").unwrap();
        fs::write(source.path().join("notes/nested/b.md"), b"bravo").unwrap();

        copy_tree(source.path(), destination.path()).unwrap();
        verify_tree(source.path(), destination.path()).unwrap();

        assert_eq!(
            fs::read(destination.path().join("notes/a.md")).unwrap(),
            b"alpha"
        );
        assert_eq!(
            fs::read(destination.path().join("notes/nested/b.md")).unwrap(),
            b"bravo"
        );
    }

    #[test]
    fn verify_tree_detects_truncated_copy() {
        let source = tempdir().unwrap();
        let destination = tempdir().unwrap();
        fs::write(source.path().join("file.txt"), b"longer content").unwrap();
        fs::write(destination.path().join("file.txt"), b"short").unwrap();

        let error = verify_tree(source.path(), destination.path()).unwrap_err();

        assert_eq!(error.kind(), ErrorKind::InvalidData);
    }
}

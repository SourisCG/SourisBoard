//! Vault discovery, creation, and relocation.
//!
//! A vault is a regular directory containing `.sourisboard/vault.json`. The
//! marker is the only source of truth for a vault's identity, which makes the
//! directory safe to move or copy outside of SourisBoard.

use std::fs;
use std::io::{self, ErrorKind, Read};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use tempfile::Builder;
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
        let requested = root.as_ref().to_path_buf();
        let marker = VaultMarker::new(name)?;

        match fs::symlink_metadata(&requested) {
            Ok(metadata) => {
                if !metadata.is_dir() && !metadata.file_type().is_symlink() {
                    return Err(VaultError::InvalidVault {
                        reason: format!("vault root is not a directory: {}", requested.display()),
                    });
                }
                let metadata =
                    fs::metadata(&requested).map_err(|error| map_io(error, &requested))?;
                if !metadata.is_dir() {
                    return Err(VaultError::InvalidVault {
                        reason: format!("vault root is not a directory: {}", requested.display()),
                    });
                }
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(error, &requested)),
        }

        fsutil::ensure_dir(&requested).map_err(|error| map_io(error, &requested))?;
        let root = fs::canonicalize(&requested).map_err(|error| VaultError::InvalidVault {
            reason: format!(
                "failed to canonicalize vault root {}: {error}",
                requested.display()
            ),
        })?;
        if !root.is_dir() {
            return Err(VaultError::InvalidVault {
                reason: format!("vault root is not a directory: {}", root.display()),
            });
        }

        let marker_dir = root.join(MARKER_DIR);
        match fs::symlink_metadata(&marker_dir) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err(VaultError::InvalidVault {
                    reason: format!(
                        "vault marker directory is a symlink: {}",
                        marker_dir.display()
                    ),
                });
            }
            Ok(metadata) if !metadata.is_dir() => {
                return Err(VaultError::InvalidVault {
                    reason: format!(
                        "vault marker directory is not a directory: {}",
                        marker_dir.display()
                    ),
                });
            }
            Ok(_) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {
                fs::create_dir(&marker_dir).map_err(|error| map_io(error, &marker_dir))?;
            }
            Err(error) => return Err(map_io(error, &marker_dir)),
        }

        let marker_file = marker_path(&root);
        match fs::symlink_metadata(&marker_file) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err(VaultError::InvalidVault {
                    reason: format!("vault marker is a symlink: {}", marker_file.display()),
                });
            }
            Ok(_) => return Err(VaultError::VaultExists { path: marker_file }),
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(error, &marker_file)),
        }

        for dir in CONTENT_DIRS {
            let path =
                fsutil::resolve_within(&root, dir).map_err(|error| VaultError::InvalidVault {
                    reason: format!("unsafe content directory {dir}: {error}"),
                })?;
            match fs::symlink_metadata(&path) {
                Ok(metadata) if !metadata.is_dir() => {
                    return Err(VaultError::InvalidVault {
                        reason: format!("content path is not a directory: {}", path.display()),
                    });
                }
                Ok(_) => {}
                Err(error) if error.kind() == ErrorKind::NotFound => {}
                Err(error) => return Err(map_io(error, &path)),
            }
            match fs::create_dir(&path) {
                Ok(()) => {}
                Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
                Err(error) => return Err(map_io(error, &path)),
            }
            let resolved =
                fsutil::resolve_within(&root, dir).map_err(|error| VaultError::InvalidVault {
                    reason: format!("unsafe content directory {dir}: {error}"),
                })?;
            let metadata =
                fs::symlink_metadata(&resolved).map_err(|error| map_io(error, &resolved))?;
            if metadata.file_type().is_symlink() || !metadata.is_dir() {
                return Err(VaultError::InvalidVault {
                    reason: format!(
                        "content path is not a real directory: {}",
                        resolved.display()
                    ),
                });
            }
        }
        write_marker(&root, &marker)?;

        Ok(Self { root, marker })
    }

    /// Opens and validates an existing vault.
    pub fn open(root: impl AsRef<Path>) -> Result<Self, VaultError> {
        let requested = root.as_ref();
        let root = match fs::canonicalize(requested) {
            Ok(root) => root,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(VaultError::PathNotFound {
                    path: requested.to_path_buf(),
                });
            }
            Err(error) => return Err(map_io(error, requested)),
        };
        if !root.is_dir() {
            return Err(VaultError::InvalidVault {
                reason: format!("vault root is not a directory: {}", root.display()),
            });
        }

        let marker_dir = root.join(MARKER_DIR);
        let marker_dir_metadata = match fs::symlink_metadata(&marker_dir) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(VaultError::VaultNotFound { path: root });
            }
            Err(error) => return Err(map_io(error, &marker_dir)),
        };
        if marker_dir_metadata.file_type().is_symlink() {
            return Err(VaultError::InvalidVault {
                reason: format!(
                    "vault marker directory is a symlink: {}",
                    marker_dir.display()
                ),
            });
        }
        if !marker_dir_metadata.is_dir() {
            return Err(VaultError::InvalidVault {
                reason: format!(
                    "vault marker directory is not a directory: {}",
                    marker_dir.display()
                ),
            });
        }
        let canonical_marker_dir =
            fs::canonicalize(&marker_dir).map_err(|error| VaultError::InvalidVault {
                reason: format!(
                    "failed to canonicalize marker directory {}: {error}",
                    marker_dir.display()
                ),
            })?;
        if !canonical_marker_dir.starts_with(&root) {
            return Err(VaultError::InvalidVault {
                reason: format!(
                    "vault marker directory is outside the vault root: {}",
                    marker_dir.display()
                ),
            });
        }

        let marker_file = marker_path(&root);
        let marker_metadata = match fs::symlink_metadata(&marker_file) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(VaultError::VaultNotFound { path: root });
            }
            Err(error) => return Err(map_io(error, &marker_file)),
        };
        if marker_metadata.file_type().is_symlink() {
            return Err(VaultError::InvalidVault {
                reason: format!("vault marker is a symlink: {}", marker_file.display()),
            });
        }
        if !marker_metadata.is_file() {
            return Err(VaultError::InvalidVault {
                reason: format!(
                    "vault marker is not a regular file: {}",
                    marker_file.display()
                ),
            });
        }
        let canonical_marker =
            fs::canonicalize(&marker_file).map_err(|error| VaultError::InvalidVault {
                reason: format!(
                    "failed to canonicalize vault marker {}: {error}",
                    marker_file.display()
                ),
            })?;
        if !canonical_marker.starts_with(&root)
            || !canonical_marker.starts_with(&canonical_marker_dir)
        {
            return Err(VaultError::InvalidVault {
                reason: format!(
                    "vault marker is outside the vault root: {}",
                    marker_file.display()
                ),
            });
        }

        let mut marker_handle = open_read_no_follow(&canonical_marker).map_err(|error| {
            if error.kind() == ErrorKind::NotFound {
                VaultError::VaultNotFound { path: root.clone() }
            } else {
                map_io(error, &marker_file)
            }
        })?;
        if !marker_handle
            .metadata()
            .map_err(|error| map_io(error, &marker_file))?
            .is_file()
        {
            return Err(VaultError::InvalidVault {
                reason: format!(
                    "vault marker is not a regular file: {}",
                    marker_file.display()
                ),
            });
        }
        let mut raw = String::new();
        marker_handle
            .read_to_string(&mut raw)
            .map_err(|error| map_io(error, &marker_file))?;
        let marker: VaultMarker =
            serde_json::from_str(&raw).map_err(|error| VaultError::InvalidVault {
                reason: format!("failed to parse vault marker: {error}"),
            })?;
        marker.validate()?;

        for dir in CONTENT_DIRS {
            validate_content_dir(&root, dir)?;
        }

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
        if !root.is_dir() {
            return false;
        }
        let Ok(marker_dir) = fs::symlink_metadata(root.join(MARKER_DIR)) else {
            return false;
        };
        if marker_dir.file_type().is_symlink() || !marker_dir.is_dir() {
            return false;
        }
        let Ok(marker_file) = fs::symlink_metadata(marker_path(root)) else {
            return false;
        };
        marker_file.is_file() && !marker_file.file_type().is_symlink()
    }

    /// Canonical path to the vault root.
    ///
    /// Symlinks in the path supplied to [`Vault::create`] or [`Vault::open`]
    /// are resolved before the vault is returned.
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
    /// is accepted only when it is an empty real directory. The destination is
    /// resolved through its nearest existing ancestor and any symlink in that
    /// chain is rejected. Content is copied into a private temporary directory
    /// inside the destination parent, verified with BLAKE3 hashes and file
    /// types, synced, and only then renamed into place. The source is deleted
    /// after the destination has been opened and validated. The marker — and
    /// therefore the vault id — is never rewritten.
    pub fn move_to(mut self, new_root: impl AsRef<Path>) -> Result<Self, VaultError> {
        let source = fs::canonicalize(&self.root).map_err(|error| VaultError::InvalidVault {
            reason: format!(
                "failed to canonicalize vault root {}: {error}",
                self.root.display()
            ),
        })?;
        let destination = resolve_move_destination(new_root.as_ref())?;

        if source == destination {
            return Err(VaultError::InvalidVault {
                reason: "source and destination are the same directory".to_owned(),
            });
        }
        if destination.starts_with(&source) {
            return Err(VaultError::InvalidVault {
                reason: "cannot move a vault into itself".to_owned(),
            });
        }

        prepare_destination(&destination)?;
        copy_via_private_temp(&source, &destination)
            .map_err(|error| map_io(error, &destination))?;

        let relocated = match Self::open(&destination) {
            Ok(relocated) => relocated,
            Err(error) => {
                let _ = fs::remove_dir_all(&destination);
                return Err(error);
            }
        };
        if relocated.id() != self.id() {
            let _ = fs::remove_dir_all(&destination);
            return Err(VaultError::InvalidVault {
                reason: "vault marker id changed during move".to_owned(),
            });
        }

        fs::remove_dir_all(&source).map_err(|error| map_io(error, &source))?;

        self.root = relocated.root;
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

/// Returns whether `value` is a canonical, hyphenated UUID v4.
///
/// IDs are used to derive file names outside the vault, so accepting anything
/// looser than a UUID would make those paths attacker-controlled.
pub fn is_valid_vault_id(value: &str) -> bool {
    if value.len() != 36 {
        return false;
    }
    for (index, byte) in value.bytes().enumerate() {
        match index {
            8 | 13 | 18 | 23 => {
                if byte != b'-' {
                    return false;
                }
            }
            _ => {
                if !byte.is_ascii_hexdigit() {
                    return false;
                }
            }
        }
    }
    match Uuid::parse_str(value) {
        Ok(uuid) => uuid.get_version_num() == 4 && uuid.get_variant() == uuid::Variant::RFC4122,
        Err(_) => false,
    }
}

/// Validates a vault id and returns the usual vault error on failure.
pub fn validate_vault_id(value: &str) -> Result<(), VaultError> {
    if is_valid_vault_id(value) {
        Ok(())
    } else {
        Err(VaultError::InvalidVault {
            reason: "vault id must be a UUID v4".to_owned(),
        })
    }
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
    validate_vault_id(&marker.id)?;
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

fn validate_content_dir(root: &Path, dir: &str) -> Result<(), VaultError> {
    let path = root.join(dir);
    match fs::symlink_metadata(&path) {
        Ok(_) => {
            let resolved =
                fsutil::resolve_within(root, dir).map_err(|error| VaultError::InvalidVault {
                    reason: format!("unsafe content directory {dir}: {error}"),
                })?;
            let metadata =
                fs::symlink_metadata(&resolved).map_err(|error| map_io(error, &resolved))?;
            if metadata.file_type().is_symlink() || !metadata.is_dir() {
                return Err(VaultError::InvalidVault {
                    reason: format!("content path is not a real directory: {}", path.display()),
                });
            }
            Ok(())
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(map_io(error, &path)),
    }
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

fn resolve_move_destination(destination: &Path) -> Result<PathBuf, VaultError> {
    let absolute = if destination.is_absolute() {
        destination.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|error| map_io(error, destination))?
            .join(destination)
    };
    ensure_safe_destination_components(&absolute)?;

    match fs::symlink_metadata(&absolute) {
        Ok(_) => fs::canonicalize(&absolute).map_err(|error| VaultError::InvalidVault {
            reason: format!(
                "failed to canonicalize destination {}: {error}",
                absolute.display()
            ),
        }),
        Err(error) if error.kind() == ErrorKind::NotFound => {
            let parent = absolute
                .parent()
                .filter(|parent| !parent.as_os_str().is_empty())
                .ok_or_else(|| VaultError::InvalidVault {
                    reason: "destination has no parent directory".to_owned(),
                })?;
            if !parent.exists() {
                return Err(VaultError::PathNotFound {
                    path: parent.to_path_buf(),
                });
            }
            let name = absolute
                .file_name()
                .ok_or_else(|| VaultError::InvalidVault {
                    reason: "destination has no final path component".to_owned(),
                })?;
            let canonical_parent =
                fs::canonicalize(parent).map_err(|error| VaultError::InvalidVault {
                    reason: format!(
                        "failed to canonicalize destination parent {}: {error}",
                        parent.display()
                    ),
                })?;
            Ok(canonical_parent.join(name))
        }
        Err(error) => Err(map_io(error, &absolute)),
    }
}

fn ensure_safe_destination_components(path: &Path) -> Result<(), VaultError> {
    let mut current = PathBuf::new();
    for component in path.components() {
        if matches!(component, Component::ParentDir) {
            return Err(VaultError::InvalidVault {
                reason: "destination cannot contain parent traversal".to_owned(),
            });
        }
        current.push(component);
        match fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err(VaultError::InvalidVault {
                    reason: format!(
                        "destination contains a symlink component: {}",
                        current.display()
                    ),
                });
            }
            Ok(_) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => break,
            Err(error) => return Err(map_io(error, &current)),
        }
    }
    Ok(())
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

fn copy_via_private_temp(source: &Path, destination: &Path) -> io::Result<()> {
    let parent = destination
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .ok_or_else(|| io::Error::new(ErrorKind::InvalidInput, "destination has no parent"))?;

    let temp = Builder::new()
        .prefix(".sourisboard-move-")
        .tempdir_in(parent)?;
    set_private_directory_permissions(temp.path())?;

    copy_tree(source, temp.path())?;
    verify_tree(source, temp.path())?;
    sync_tree(temp.path())?;

    let temp_path = temp.keep();
    if let Err(error) = fs::rename(&temp_path, destination) {
        let _ = fs::remove_dir_all(&temp_path);
        return Err(error);
    }
    sync_directory(parent);
    Ok(())
}

#[cfg(unix)]
fn set_private_directory_permissions(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;

    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
}

#[cfg(not(unix))]
fn set_private_directory_permissions(_path: &Path) -> io::Result<()> {
    Ok(())
}

fn copy_tree(source: &Path, destination: &Path) -> io::Result<()> {
    let source = fs::canonicalize(source)?;
    let destination_metadata = fs::symlink_metadata(destination)?;
    if destination_metadata.file_type().is_symlink() || !destination_metadata.is_dir() {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            format!(
                "copy destination is not a real directory: {}",
                destination.display()
            ),
        ));
    }

    for entry in WalkDir::new(&source).follow_links(false) {
        let entry = entry.map_err(io::Error::other)?;
        let relative = entry
            .path()
            .strip_prefix(&source)
            .map_err(|error| io::Error::new(ErrorKind::InvalidData, error.to_string()))?;
        let target = destination.join(relative);
        let file_type = entry.file_type();

        if file_type.is_symlink() {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!(
                    "symlinks are not allowed in a moved vault: {}",
                    entry.path().display()
                ),
            ));
        }
        if file_type.is_dir() {
            fs::create_dir_all(&target)?;
        } else if file_type.is_file() {
            copy_file(entry.path(), &target)?;
        } else {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("unsupported file type: {}", entry.path().display()),
            ));
        }
    }
    Ok(())
}

fn copy_file(source: &Path, target: &Path) -> io::Result<()> {
    let source_metadata = fs::symlink_metadata(source)?;
    if source_metadata.file_type().is_symlink() || !source_metadata.is_file() {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            format!("not a regular file: {}", source.display()),
        ));
    }

    let mut input = open_read_no_follow(source)?;
    let opened_metadata = input.metadata()?;
    if !opened_metadata.is_file() {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            format!("not a regular file: {}", source.display()),
        ));
    }
    let mut output = open_new_private_file(target)?;
    let copied = io::copy(&mut input, &mut output)?;
    output.sync_all()?;
    if copied != opened_metadata.len() {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            format!(
                "incomplete copy for {}: copied {copied} of {} bytes",
                source.display(),
                opened_metadata.len()
            ),
        ));
    }
    copy_permissions(&opened_metadata, target)
}

fn verify_tree(source: &Path, destination: &Path) -> io::Result<()> {
    let source = fs::canonicalize(source)?;
    for entry in WalkDir::new(&source).follow_links(false) {
        let entry = entry.map_err(io::Error::other)?;
        let relative = entry
            .path()
            .strip_prefix(&source)
            .map_err(|error| io::Error::new(ErrorKind::InvalidData, error.to_string()))?;
        let target = destination.join(relative);
        let source_metadata = fs::symlink_metadata(entry.path())?;
        let target_metadata = fs::symlink_metadata(&target)?;

        if source_metadata.file_type().is_symlink() || target_metadata.file_type().is_symlink() {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("symlink found while verifying {}", target.display()),
            ));
        }

        if source_metadata.is_dir() {
            if !target_metadata.is_dir() {
                return Err(io::Error::new(
                    ErrorKind::InvalidData,
                    format!("expected directory at {}", target.display()),
                ));
            }
        } else if source_metadata.is_file() {
            if !target_metadata.is_file() {
                return Err(io::Error::new(
                    ErrorKind::InvalidData,
                    format!("expected file at {}", target.display()),
                ));
            }
            let source_hash = hash_file(entry.path())?;
            let target_hash = hash_file(&target)?;
            if source_hash != target_hash {
                return Err(io::Error::new(
                    ErrorKind::InvalidData,
                    format!("content hash mismatch at {}", target.display()),
                ));
            }
        } else {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("unsupported file type: {}", entry.path().display()),
            ));
        }
    }
    Ok(())
}

fn hash_file(path: &Path) -> io::Result<blake3::Hash> {
    let mut file = open_read_no_follow(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            format!("not a regular file: {}", path.display()),
        ));
    }

    let mut hasher = blake3::Hasher::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finalize())
}

#[cfg(unix)]
fn open_read_no_follow(path: &Path) -> io::Result<fs::File> {
    use std::os::unix::fs::OpenOptionsExt;

    fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
}

#[cfg(not(unix))]
fn open_read_no_follow(path: &Path) -> io::Result<fs::File> {
    fs::File::open(path)
}

#[cfg(unix)]
fn open_new_private_file(path: &Path) -> io::Result<fs::File> {
    use std::os::unix::fs::OpenOptionsExt;

    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
}

#[cfg(not(unix))]
fn open_new_private_file(path: &Path) -> io::Result<fs::File> {
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
}

#[cfg(unix)]
fn copy_permissions(metadata: &fs::Metadata, target: &Path) -> io::Result<()> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};

    let mode = metadata.mode() & 0o777;
    fs::set_permissions(target, fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn copy_permissions(metadata: &fs::Metadata, target: &Path) -> io::Result<()> {
    fs::set_permissions(target, metadata.permissions())
}

#[cfg(unix)]
fn sync_tree(root: &Path) -> io::Result<()> {
    let mut directories = Vec::new();
    for entry in WalkDir::new(root).follow_links(false) {
        let entry = entry.map_err(io::Error::other)?;
        if entry.file_type().is_dir() {
            directories.push(entry.path().to_path_buf());
        } else if entry.file_type().is_file() {
            fs::File::open(entry.path())?.sync_all()?;
        }
    }
    for directory in directories.into_iter().rev() {
        fs::File::open(directory)?.sync_all()?;
    }
    Ok(())
}

#[cfg(not(unix))]
fn sync_tree(_root: &Path) -> io::Result<()> {
    Ok(())
}

#[cfg(unix)]
fn sync_directory(path: &Path) {
    if let Ok(directory) = fs::File::open(path) {
        let _ = directory.sync_all();
    }
}

#[cfg(not(unix))]
fn sync_directory(_path: &Path) {}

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

    #[test]
    fn verify_tree_detects_same_size_tampered_copy() {
        let source = tempdir().unwrap();
        let destination = tempdir().unwrap();
        fs::write(source.path().join("file.txt"), b"same-size").unwrap();
        fs::write(destination.path().join("file.txt"), b"tampered!").unwrap();
        assert_eq!(
            fs::metadata(source.path().join("file.txt")).unwrap().len(),
            fs::metadata(destination.path().join("file.txt"))
                .unwrap()
                .len()
        );

        let error = verify_tree(source.path(), destination.path()).unwrap_err();

        assert_eq!(error.kind(), ErrorKind::InvalidData);
        assert!(error.to_string().contains("hash mismatch"));
    }

    #[cfg(unix)]
    #[test]
    fn copy_tree_rejects_symlinks_in_the_source() {
        use std::os::unix::fs::symlink;

        let source = tempdir().unwrap();
        let destination = tempdir().unwrap();
        let outside = tempdir().unwrap();
        fs::write(outside.path().join("secret"), b"secret").unwrap();
        symlink(outside.path().join("secret"), source.path().join("link")).unwrap();

        let error = copy_tree(source.path(), destination.path()).unwrap_err();

        assert_eq!(error.kind(), ErrorKind::InvalidData);
        assert!(!destination.path().join("link").exists());
    }

    #[cfg(unix)]
    #[test]
    fn verify_tree_rejects_symlinked_destinations() {
        use std::os::unix::fs::symlink;

        let source = tempdir().unwrap();
        let destination = tempdir().unwrap();
        fs::write(source.path().join("file.txt"), b"content").unwrap();
        symlink(
            source.path().join("file.txt"),
            destination.path().join("file.txt"),
        )
        .unwrap();

        assert!(verify_tree(source.path(), destination.path()).is_err());
    }
}

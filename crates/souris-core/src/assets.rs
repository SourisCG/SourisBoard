//! Vault-scoped binary media assets (`assets/`).
//!
//! Stores user-uploaded images and videos inside `<vault>/assets/` with strict
//! extension/MIME allowlists, path confinement via [`fsutil::resolve_within`],
//! and atomic writes.

use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

use thiserror::Error;
use uuid::Uuid;

use crate::fsutil;
use crate::notes::slugify;

/// Default vault subdirectory for media assets.
pub const ASSETS_DIR: &str = "assets";
/// Maximum accepted asset size in bytes (50 MiB).
pub const MAX_ASSET_BYTES: usize = 50 * 1024 * 1024;

/// Errors returned by [`AssetService`].
#[derive(Debug, Error)]
pub enum AssetError {
    /// The provided file name or relative path is invalid.
    #[error("invalid asset name: {reason}")]
    InvalidName { reason: String },
    /// The asset format is not in the supported image/video allowlist.
    #[error("unsupported asset type: {reason}")]
    UnsupportedType { reason: String },
    /// The asset is empty or exceeds [`MAX_ASSET_BYTES`].
    #[error("asset size out of bounds: {reason}")]
    InvalidSize { reason: String },
    /// The requested asset does not exist.
    #[error("asset not found: {}", .path.display())]
    PathNotFound { path: PathBuf },
    /// The requested path escapes the vault root.
    #[error("unsafe asset path: {reason}")]
    UnsafePath { reason: String },
    /// Permission was denied by the operating system.
    #[error("permission denied accessing {}", .path.display())]
    PermissionDenied {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    /// Any other I/O error.
    #[error("asset I/O error at {}: {source}", .path.display())]
    Io {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
}

impl AssetError {
    /// Returns the stable machine-readable error code expected by the UI.
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidName { .. } | Self::UnsafePath { .. } => "invalid_name",
            Self::UnsupportedType { .. } | Self::InvalidSize { .. } => "invalid_content",
            Self::PathNotFound { .. } => "path_not_found",
            Self::PermissionDenied { .. } => "permission_denied",
            Self::Io { .. } => "io_error",
        }
    }
}

/// Asset bytes and inferred MIME type returned by [`AssetService::read_asset`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AssetData {
    /// Normalized vault-relative path (`assets/...`).
    pub path: String,
    /// Inferred MIME type.
    pub mime_type: String,
    /// Raw file bytes.
    pub bytes: Vec<u8>,
}

/// Vault-scoped service for saving and reading image/video assets.
#[derive(Debug, Clone)]
pub struct AssetService {
    root: PathBuf,
}

impl AssetService {
    /// Creates an asset service rooted at `vault_root`.
    pub fn new(vault_root: impl AsRef<Path>) -> Result<Self, AssetError> {
        let root = fs::canonicalize(vault_root.as_ref())
            .map_err(|error| map_io(error, vault_root.as_ref()))?;
        fsutil::ensure_dir(root.join(ASSETS_DIR))
            .map_err(|error| map_io(error, &root.join(ASSETS_DIR)))?;
        Ok(Self { root })
    }

    /// Saves `bytes` under `<vault>/assets/` and returns the vault-relative path.
    pub fn save_asset(
        &self,
        file_name: &str,
        mime_type: &str,
        bytes: &[u8],
    ) -> Result<String, AssetError> {
        if bytes.is_empty() {
            return Err(AssetError::InvalidSize {
                reason: "asset payload is empty".to_owned(),
            });
        }
        if bytes.len() > MAX_ASSET_BYTES {
            return Err(AssetError::InvalidSize {
                reason: format!("asset exceeds the {MAX_ASSET_BYTES} byte limit"),
            });
        }

        let (stem, ext) = resolve_stem_and_extension(file_name, mime_type)?;
        let base_stem = slugify(&stem);
        let safe_stem = if base_stem.is_empty() {
            "asset".to_owned()
        } else {
            base_stem
        };

        let mut candidate = format!("{ASSETS_DIR}/{safe_stem}.{ext}");
        let mut target = fsutil::resolve_within(&self.root, &candidate).map_err(|error| {
            AssetError::UnsafePath {
                reason: error.to_string(),
            }
        })?;

        if target.exists() {
            let suffix = &Uuid::new_v4().simple().to_string()[..8];
            candidate = format!("{ASSETS_DIR}/{safe_stem}-{suffix}.{ext}");
            target = fsutil::resolve_within(&self.root, &candidate).map_err(|error| {
                AssetError::UnsafePath {
                    reason: error.to_string(),
                }
            })?;
        }

        fsutil::atomic_write(&target, bytes).map_err(|error| map_io(error, &target))?;
        Ok(candidate)
    }

    /// Reads an asset from `<vault>/assets/...` by vault-relative path.
    pub fn read_asset(&self, relative_path: &str) -> Result<AssetData, AssetError> {
        let normalized = normalize_asset_path(relative_path)?;
        let resolved = fsutil::resolve_within(&self.root, &normalized).map_err(|error| {
            AssetError::UnsafePath {
                reason: error.to_string(),
            }
        })?;

        let metadata = fs::metadata(&resolved).map_err(|error| map_io(error, &resolved))?;
        if !metadata.is_file() {
            return Err(AssetError::PathNotFound { path: resolved });
        }
        if metadata.len() > MAX_ASSET_BYTES as u64 {
            return Err(AssetError::InvalidSize {
                reason: format!("asset exceeds the {MAX_ASSET_BYTES} byte limit"),
            });
        }

        let ext = resolved
            .extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase())
            .unwrap_or_default();
        let mime_type = mime_for_extension(&ext).ok_or_else(|| AssetError::UnsupportedType {
            reason: format!("unsupported asset extension: {ext}"),
        })?;

        let bytes = fs::read(&resolved).map_err(|error| map_io(error, &resolved))?;
        Ok(AssetData {
            path: normalized,
            mime_type: mime_type.to_owned(),
            bytes,
        })
    }
}

fn normalize_asset_path(input: &str) -> Result<String, AssetError> {
    let trimmed = input.trim().trim_start_matches("./");
    if trimmed.is_empty() {
        return Err(AssetError::InvalidName {
            reason: "asset path is empty".to_owned(),
        });
    }
    if trimmed.contains('\\') || trimmed.contains("..") {
        return Err(AssetError::InvalidName {
            reason: format!("invalid asset path: {input}"),
        });
    }
    let normalized = if trimmed.starts_with("assets/") {
        trimmed.to_owned()
    } else {
        format!("{ASSETS_DIR}/{trimmed}")
    };
    Ok(normalized)
}

fn resolve_stem_and_extension(
    file_name: &str,
    mime_type: &str,
) -> Result<(String, &'static str), AssetError> {
    let base_name = Path::new(file_name.trim())
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("asset");

    let path = Path::new(base_name);
    let raw_ext = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("asset")
        .to_owned();

    if let Some(ext) = normalize_allowed_extension(&raw_ext) {
        return Ok((stem, ext));
    }
    if let Some(ext) = extension_for_mime(mime_type) {
        return Ok((stem, ext));
    }

    Err(AssetError::UnsupportedType {
        reason: format!("unsupported file type ({raw_ext} / {mime_type})"),
    })
}

fn normalize_allowed_extension(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("png"),
        "jpg" | "jpeg" => Some("jpg"),
        "gif" => Some("gif"),
        "webp" => Some("webp"),
        "svg" => Some("svg"),
        "avif" => Some("avif"),
        "bmp" => Some("bmp"),
        "mp4" => Some("mp4"),
        "webm" => Some("webm"),
        "ogg" | "ogv" => Some("ogv"),
        "mov" => Some("mov"),
        "m4v" => Some("m4v"),
        _ => None,
    }
}

fn extension_for_mime(mime_type: &str) -> Option<&'static str> {
    match mime_type.trim().to_ascii_lowercase().as_str() {
        "image/png" => Some("png"),
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        "image/svg+xml" => Some("svg"),
        "image/avif" => Some("avif"),
        "image/bmp" => Some("bmp"),
        "video/mp4" => Some("mp4"),
        "video/webm" => Some("webm"),
        "video/ogg" => Some("ogv"),
        "video/quicktime" => Some("mov"),
        "video/x-m4v" => Some("m4v"),
        _ => None,
    }
}

fn mime_for_extension(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        "avif" => Some("image/avif"),
        "bmp" => Some("image/bmp"),
        "mp4" => Some("video/mp4"),
        "webm" => Some("video/webm"),
        "ogv" | "ogg" => Some("video/ogg"),
        "mov" => Some("video/quicktime"),
        "m4v" => Some("video/x-m4v"),
        _ => None,
    }
}

fn map_io(error: io::Error, path: &Path) -> AssetError {
    match error.kind() {
        ErrorKind::NotFound => AssetError::PathNotFound {
            path: path.to_path_buf(),
        },
        ErrorKind::PermissionDenied => AssetError::PermissionDenied {
            path: path.to_path_buf(),
            source: error,
        },
        _ => AssetError::Io {
            path: path.to_path_buf(),
            source: error,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn saves_and_reads_image_and_video_assets() {
        let dir = tempdir().unwrap();
        let service = AssetService::new(dir.path()).unwrap();

        let img_path = service
            .save_asset("Diagram Preview.PNG", "image/png", b"png-bytes")
            .unwrap();
        assert_eq!(img_path, "assets/diagram-preview.png");

        let read_img = service.read_asset(&img_path).unwrap();
        assert_eq!(read_img.mime_type, "image/png");
        assert_eq!(read_img.bytes, b"png-bytes");

        let vid_path = service
            .save_asset("Demo Clip.mp4", "video/mp4", b"mp4-bytes")
            .unwrap();
        assert_eq!(vid_path, "assets/demo-clip.mp4");

        let read_vid = service.read_asset("./assets/demo-clip.mp4").unwrap();
        assert_eq!(read_vid.mime_type, "video/mp4");
        assert_eq!(read_vid.bytes, b"mp4-bytes");
    }

    #[test]
    fn deduplicates_colliding_asset_names() {
        let dir = tempdir().unwrap();
        let service = AssetService::new(dir.path()).unwrap();

        let first = service
            .save_asset("photo.jpg", "image/jpeg", b"one")
            .unwrap();
        let second = service
            .save_asset("photo.jpg", "image/jpeg", b"two")
            .unwrap();

        assert_eq!(first, "assets/photo.jpg");
        assert_ne!(second, first);
        assert!(second.starts_with("assets/photo-"));
        assert!(second.ends_with(".jpg"));
    }

    #[test]
    fn rejects_unsupported_types_and_path_traversal() {
        let dir = tempdir().unwrap();
        let service = AssetService::new(dir.path()).unwrap();

        assert!(matches!(
            service.save_asset("malware.exe", "application/octet-stream", b"x"),
            Err(AssetError::UnsupportedType { .. })
        ));
        assert!(matches!(
            service.save_asset("empty.png", "image/png", b""),
            Err(AssetError::InvalidSize { .. })
        ));
        assert!(matches!(
            service.read_asset("../secret.png"),
            Err(AssetError::InvalidName { .. })
        ));
    }
}

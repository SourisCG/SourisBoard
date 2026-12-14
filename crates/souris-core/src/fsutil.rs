//! Small, dependency-light filesystem helpers used by the vault and registry.
//!
//! Writes are atomic: the payload is written to a temporary file in the same
//! directory, flushed to disk, then renamed over the destination. Keeping the
//! temporary file in the destination directory guarantees the final rename
//! never crosses a filesystem boundary.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};

use tempfile::Builder;

const TEMP_FILE_PREFIX: &str = ".sourisboard-tmp-";

/// Atomically writes `bytes` to `path`.
///
/// Missing parent directories are created. An existing file is replaced in a
/// single rename. On Unix the parent directory is synced afterwards on a
/// best-effort basis so the rename survives a crash.
pub fn atomic_write(path: impl AsRef<Path>, bytes: impl AsRef<[u8]>) -> io::Result<()> {
    let path = path.as_ref();
    let parent = parent_dir(path);
    ensure_dir(parent)?;

    let mut temp = Builder::new()
        .prefix(TEMP_FILE_PREFIX)
        .tempfile_in(parent)?;

    temp.write_all(bytes.as_ref())?;
    temp.flush()?;
    temp.as_file().sync_all()?;

    temp.persist(path).map_err(|error| error.error)?;

    sync_parent_dir(parent);
    Ok(())
}

/// Reads a UTF-8 file into a string.
pub fn read_to_string(path: impl AsRef<Path>) -> io::Result<String> {
    fs::read_to_string(path)
}

/// Creates `path` and any missing ancestors. Existing directories are fine.
pub fn ensure_dir(path: impl AsRef<Path>) -> io::Result<()> {
    fs::create_dir_all(path)
}

/// Resolves `relative` below `root` without allowing it to escape.
///
/// Absolute paths, Windows path prefixes, and `..` components are rejected.
/// The nearest existing ancestor is canonicalized before the missing tail is
/// appended, so a symlink anywhere in the existing chain that points outside
/// `root` is rejected. Existing symlinks whose target stays inside `root` are
/// resolved to their canonical target. If `root` itself cannot be
/// canonicalized, the helper fails closed.
pub fn resolve_within(root: impl AsRef<Path>, relative: impl AsRef<Path>) -> io::Result<PathBuf> {
    let relative = relative.as_ref();
    if relative.as_os_str().is_empty() {
        return Err(invalid_input("relative path is empty"));
    }
    if relative.is_absolute() {
        return Err(invalid_input("absolute paths are not allowed"));
    }

    let mut parts = Vec::new();
    for component in relative.components() {
        match component {
            Component::Normal(part) => {
                let text = part.to_string_lossy();
                if text.contains('\\') {
                    return Err(invalid_input("backslashes are not allowed in paths"));
                }
                if is_windows_drive_prefix(&text) {
                    return Err(invalid_input("Windows drive prefixes are not allowed"));
                }
                parts.push(part.to_os_string());
            }
            Component::CurDir => {}
            Component::ParentDir => {
                return Err(invalid_input("parent traversal is not allowed"));
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err(invalid_input("absolute paths are not allowed"));
            }
        }
    }
    if parts.is_empty() {
        return Err(invalid_input("relative path is empty"));
    }

    let canonical_root =
        fs::canonicalize(root.as_ref()).map_err(|error| with_context(error, root.as_ref()))?;
    if !canonical_root.is_dir() {
        return Err(invalid_input("containment root is not a directory"));
    }

    let mut candidate = canonical_root.clone();
    for part in parts {
        candidate.push(part);
    }

    let mut ancestor = candidate.as_path();
    loop {
        match fs::symlink_metadata(ancestor) {
            Ok(_) => break,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                ancestor = ancestor
                    .parent()
                    .filter(|parent| !parent.as_os_str().is_empty())
                    .ok_or_else(|| invalid_input("path has no existing ancestor"))?;
                if !ancestor.starts_with(&canonical_root) {
                    return Err(escape_error());
                }
            }
            Err(error) => return Err(with_context(error, ancestor)),
        }
    }

    let canonical_ancestor =
        fs::canonicalize(ancestor).map_err(|error| with_context(error, ancestor))?;
    if !canonical_ancestor.starts_with(&canonical_root) {
        return Err(escape_error());
    }

    let suffix = candidate
        .strip_prefix(ancestor)
        .map_err(|_| invalid_input("failed to resolve path below the containment root"))?;
    let resolved = if suffix.as_os_str().is_empty() {
        canonical_ancestor
    } else {
        canonical_ancestor.join(suffix)
    };
    if !resolved.starts_with(&canonical_root) {
        return Err(escape_error());
    }
    Ok(resolved)
}

fn with_context(error: io::Error, path: &Path) -> io::Error {
    io::Error::new(error.kind(), format!("{}: {error}", path.display()))
}

fn invalid_input(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

fn is_windows_drive_prefix(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

fn escape_error() -> io::Error {
    io::Error::new(
        io::ErrorKind::PermissionDenied,
        "path escapes the containment root or follows an escaping symlink",
    )
}

fn parent_dir(path: &Path) -> &Path {
    path.parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

#[cfg(unix)]
fn sync_parent_dir(parent: &Path) {
    if let Ok(dir) = File::open(parent) {
        let _ = dir.sync_all();
    }
}

#[cfg(not(unix))]
fn sync_parent_dir(_parent: &Path) {}

#[cfg(test)]
#[path = "unit_tests/fsutil.rs"]
mod tests;

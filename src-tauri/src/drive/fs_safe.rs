use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use souris_core::fsutil::{atomic_write, resolve_within};
use souris_drive::normalize_relative_path;

use super::error::DriveFailure;

fn io_failure(action: &str, path: &Path, error: io::Error) -> DriveFailure {
    DriveFailure::io(format!("{action} {}: {error}", path.display()))
}

pub(crate) fn canonical_root(root: &Path) -> Result<PathBuf, DriveFailure> {
    let canonical = fs::canonicalize(root)
        .map_err(|error| io_failure("failed to resolve the vault root", root, error))?;
    if !canonical.is_dir() {
        return Err(DriveFailure::io("the vault root is not a directory"));
    }
    Ok(canonical)
}

fn path_parts(relative: &str) -> Result<Vec<OsString>, DriveFailure> {
    let normalized = normalize_relative_path(relative)
        .filter(|path| !path.is_empty())
        .ok_or_else(|| DriveFailure::io(format!("unsafe relative path: {relative}")))?;
    Ok(normalized.split('/').map(OsString::from).collect())
}

fn reject_symlink(path: &Path) -> Result<(), DriveFailure> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(DriveFailure::io(format!(
            "refusing to follow symlink {}",
            path.display()
        ))),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(io_failure("failed to inspect", path, error)),
    }
}

fn ensure_parent_components(canonical: &Path, parts: &[OsString]) -> Result<PathBuf, DriveFailure> {
    let mut parent = canonical.to_path_buf();
    for part in parts {
        let candidate = parent.join(part);
        match fs::symlink_metadata(&candidate) {
            Ok(metadata) => {
                if metadata.file_type().is_symlink() {
                    let target = fs::canonicalize(&candidate).map_err(|error| {
                        io_failure("failed to resolve symlinked directory", &candidate, error)
                    })?;
                    if !target.starts_with(canonical) {
                        return Err(DriveFailure::io(format!(
                            "refusing to write through a symlink outside the vault: {}",
                            candidate.display()
                        )));
                    }
                    if !target.is_dir() {
                        return Err(DriveFailure::io(format!(
                            "{} is not a directory",
                            candidate.display()
                        )));
                    }
                    parent = target;
                } else if metadata.is_dir() {
                    parent = candidate;
                } else {
                    return Err(DriveFailure::io(format!(
                        "{} is not a directory",
                        candidate.display()
                    )));
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                fs::create_dir(&candidate)
                    .map_err(|error| io_failure("failed to create directory", &candidate, error))?;
                parent = candidate;
            }
            Err(error) => return Err(io_failure("failed to inspect", &candidate, error)),
        }
        if !parent.starts_with(canonical) {
            return Err(DriveFailure::io(format!(
                "path escapes the vault: {}",
                parent.display()
            )));
        }
    }
    Ok(parent)
}

/// Resolves an existing vault-relative path for reading.
pub(crate) fn resolve_for_read(root: &Path, relative: &str) -> Result<PathBuf, DriveFailure> {
    let canonical = canonical_root(root)?;
    let normalized = normalize_relative_path(relative)
        .filter(|path| !path.is_empty())
        .ok_or_else(|| DriveFailure::io(format!("unsafe relative path: {relative}")))?;
    let original = canonical.join(&normalized);
    reject_symlink(&original)?;
    let resolved = resolve_within(&canonical, &normalized)
        .map_err(|error| io_failure("failed to resolve", &original, error))?;
    if !resolved.starts_with(&canonical) {
        return Err(DriveFailure::io(format!(
            "path escapes the vault: {}",
            original.display()
        )));
    }
    Ok(resolved)
}

/// Resolves a vault-relative path for writing, safely creating missing parent
/// directories one component at a time and rejecting a symlinked final path.
pub(crate) fn resolve_for_write(root: &Path, relative: &str) -> Result<PathBuf, DriveFailure> {
    let canonical = canonical_root(root)?;
    let parts = path_parts(relative)?;
    let (last, parents) = parts
        .split_last()
        .ok_or_else(|| DriveFailure::io("relative path is empty"))?;
    let parent = ensure_parent_components(&canonical, parents)?;
    let destination = parent.join(last);
    reject_symlink(&destination)?;
    if fs::symlink_metadata(&destination).is_ok_and(|metadata| metadata.is_dir()) {
        return Err(DriveFailure::io(format!(
            "{} is a directory",
            destination.display()
        )));
    }
    let resolved = resolve_within(&canonical, relative_path(&parts))
        .map_err(|error| io_failure("failed to resolve", &destination, error))?;
    if !resolved.starts_with(&canonical) {
        return Err(DriveFailure::io(format!(
            "path escapes the vault: {}",
            destination.display()
        )));
    }
    // Reject a final symlink even if it was introduced after the first check.
    reject_symlink(&destination)?;
    Ok(resolved)
}

fn relative_path(parts: &[OsString]) -> String {
    parts
        .iter()
        .map(|part| part.to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

/// Atomically writes `bytes` below `root` after validating every path component.
pub(crate) fn write_atomic(
    root: &Path,
    relative: &str,
    bytes: &[u8],
) -> Result<PathBuf, DriveFailure> {
    let destination = resolve_for_write(root, relative)?;
    let parent = destination
        .parent()
        .ok_or_else(|| DriveFailure::io("write destination has no parent"))?;
    let canonical_parent = fs::canonicalize(parent)
        .map_err(|error| io_failure("failed to resolve the destination parent", parent, error))?;
    let canonical = canonical_root(root)?;
    if !canonical_parent.starts_with(&canonical) {
        return Err(DriveFailure::io(format!(
            "write destination escapes the vault: {}",
            destination.display()
        )));
    }
    atomic_write(&destination, bytes)
        .map_err(|error| io_failure("failed to write", &destination, error))?;
    Ok(destination)
}

/// Removes a vault-relative file without following a final symlink.
pub(crate) fn remove_file(root: &Path, relative: &str) -> Result<(), DriveFailure> {
    let resolved = resolve_for_read(root, relative)?;
    match fs::remove_file(&resolved) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(io_failure("failed to remove", &resolved, error)),
    }
}

/// Lists a vault-relative directory without following a final symlink.
pub(crate) fn list_dir(root: &Path, relative: &str) -> Result<Vec<String>, DriveFailure> {
    let resolved = resolve_for_read(root, relative)?;
    let entries = fs::read_dir(&resolved)
        .map_err(|error| io_failure("failed to read directory", &resolved, error))?;
    Ok(entries
        .filter_map(Result::ok)
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect())
}

/// Rejects a `.trash` directory that is itself a symlink.
pub(crate) fn reject_trash_symlink(root: &Path) -> Result<(), DriveFailure> {
    let canonical = canonical_root(root)?;
    reject_symlink(&canonical.join(".trash"))
}

/// Moves a vault-relative file to `destination_relative` within the vault.
pub(crate) fn move_file(
    root: &Path,
    relative: &str,
    destination_relative: &str,
) -> Result<(), DriveFailure> {
    let source = resolve_for_read(root, relative)?;
    let destination = resolve_for_write(root, destination_relative)?;
    fs::rename(&source, &destination)
        .map_err(|error| io_failure("failed to move file to the local trash", &source, error))
}

/// Creates a directory (and missing ancestors) with mode 0700 on Unix.
pub(crate) fn ensure_private_dir(path: &Path) -> Result<(), DriveFailure> {
    fs::create_dir_all(path)
        .map_err(|error| io_failure("failed to create a private directory", path, error))?;
    reject_symlink(path)?;
    set_permissions(path, 0o700)
}

/// Atomically writes an absolute app-config path, rejecting symlinked finals.
pub(crate) fn write_private_file(path: &Path, bytes: &[u8]) -> Result<(), DriveFailure> {
    let parent = path
        .parent()
        .ok_or_else(|| DriveFailure::io("private file has no parent directory"))?;
    ensure_private_dir(parent)?;
    reject_symlink(path)?;
    atomic_write(path, bytes)
        .map_err(|error| io_failure("failed to write private file", path, error))?;
    set_permissions(path, 0o600)
}

/// Rejects a symlinked manifest/settings file and tightens its permissions.
pub(crate) fn secure_existing_file(path: &Path) -> Result<(), DriveFailure> {
    reject_symlink(path)?;
    if path.exists() {
        set_permissions(path, 0o600)?;
    }
    Ok(())
}

#[cfg(unix)]
fn set_permissions(path: &Path, mode: u32) -> Result<(), DriveFailure> {
    use std::os::unix::fs::PermissionsExt as _;

    fs::set_permissions(path, fs::Permissions::from_mode(mode))
        .map_err(|error| io_failure("failed to set permissions", path, error))
}

#[cfg(not(unix))]
fn set_permissions(_path: &Path, _mode: u32) -> Result<(), DriveFailure> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn writes_into_missing_directories_safely() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("vault");
        fs::create_dir(&root).unwrap();

        write_atomic(&root, "notes/nested/new.md", b"hello").unwrap();

        assert_eq!(
            fs::read(root.join("notes/nested/new.md")).unwrap(),
            b"hello"
        );
    }

    #[cfg(unix)]
    #[test]
    fn rejects_final_symlink_destinations() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("vault");
        let outside = dir.path().join("outside.md");
        fs::create_dir(&root).unwrap();
        fs::write(&outside, b"protected").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, root.join("link.md")).unwrap();

        assert!(write_atomic(&root, "link.md", b"overwrite").is_err());
        assert_eq!(fs::read(&outside).unwrap(), b"protected");
    }

    #[cfg(unix)]
    #[test]
    fn allows_symlinked_parents_that_stay_inside_the_vault() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("vault");
        fs::create_dir_all(root.join("real")).unwrap();
        std::os::unix::fs::symlink(root.join("real"), root.join("alias")).unwrap();

        write_atomic(&root, "alias/file.md", b"inside").unwrap();

        assert_eq!(fs::read(root.join("real/file.md")).unwrap(), b"inside");
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_parents_outside_the_vault() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("vault");
        let outside = dir.path().join("outside");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();

        assert!(write_atomic(&root, "escape/file.md", b"nope").is_err());
        assert!(!outside.join("file.md").exists());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_trash_directories() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("vault");
        let outside = dir.path().join("outside");
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::create_dir(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, root.join(".trash")).unwrap();

        assert!(reject_trash_symlink(&root).is_err());
        assert!(move_file(&root, "notes/a.md", ".trash/notes/a.md").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_conflict_and_remove_targets() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("vault");
        let outside = dir.path().join("outside.md");
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(&outside, b"protected").unwrap();
        std::os::unix::fs::symlink(&outside, root.join("notes/conflict.md")).unwrap();

        assert!(write_atomic(&root, "notes/conflict.md", b"overwrite").is_err());
        assert!(remove_file(&root, "notes/conflict.md").is_err());
        assert_eq!(fs::read(&outside).unwrap(), b"protected");
    }

    #[test]
    fn private_files_are_written_atomically() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config/drive.json");

        write_private_file(&path, b"{}").unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"{}");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }
}

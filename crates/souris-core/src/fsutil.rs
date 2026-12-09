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
mod tests {
    use std::io::ErrorKind;

    use tempfile::tempdir;

    use super::*;

    #[test]
    fn atomic_write_creates_missing_parents() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a/b/c/file.txt");

        atomic_write(&path, b"hello").unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"hello");
    }

    #[test]
    fn atomic_write_overwrites_existing_file() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("file.txt");
        fs::write(&path, b"a much longer old value").unwrap();

        atomic_write(&path, b"new").unwrap();

        assert_eq!(read_to_string(&path).unwrap(), "new");
    }

    #[test]
    fn atomic_write_preserves_exact_bytes() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("blob.bin");
        let bytes: Vec<u8> = (0..=255).collect();

        atomic_write(&path, &bytes).unwrap();

        assert_eq!(fs::read(&path).unwrap(), bytes);
    }

    #[test]
    fn atomic_write_leaves_no_temporary_files() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("file.txt");

        atomic_write(&path, b"first").unwrap();
        atomic_write(&path, b"second").unwrap();

        let entries: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(entries, vec![std::ffi::OsString::from("file.txt")]);
    }

    #[test]
    fn atomic_write_supports_empty_payloads() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("empty.txt");

        atomic_write(&path, b"").unwrap();

        assert_eq!(fs::read(&path).unwrap(), Vec::<u8>::new());
    }

    #[test]
    fn read_to_string_reports_missing_files() {
        let dir = tempdir().unwrap();
        let error = read_to_string(dir.path().join("missing")).unwrap_err();

        assert_eq!(error.kind(), ErrorKind::NotFound);
    }

    #[test]
    fn ensure_dir_is_idempotent() {
        let dir = tempdir().unwrap();
        let nested = dir.path().join("one/two");

        ensure_dir(&nested).unwrap();
        ensure_dir(&nested).unwrap();

        assert!(nested.is_dir());
    }

    #[test]
    fn resolve_within_accepts_safe_relative_paths() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("root");
        fs::create_dir_all(root.join("notes/nested")).unwrap();

        let resolved = resolve_within(&root, "notes/nested/new.md").unwrap();

        assert!(resolved.starts_with(fs::canonicalize(&root).unwrap()));
        assert!(resolved.ends_with("new.md"));
    }

    #[test]
    fn resolve_within_existing_files_have_no_trailing_separator() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("root");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("file.txt"), b"content").unwrap();

        let resolved = resolve_within(&root, "file.txt").unwrap();

        assert_eq!(resolved, fs::canonicalize(root.join("file.txt")).unwrap());
        assert!(resolved.is_file());
    }

    #[test]
    fn resolve_within_rejects_absolute_and_parent_paths() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("root");
        fs::create_dir(&root).unwrap();

        for relative in [
            PathBuf::from("/etc/passwd"),
            PathBuf::from("../escape"),
            PathBuf::from("notes/../../escape"),
            PathBuf::from(r"notes\..\escape"),
            PathBuf::from(r"C:\Windows\system32"),
            PathBuf::from(""),
        ] {
            let error = resolve_within(&root, &relative).unwrap_err();
            assert!(
                matches!(
                    error.kind(),
                    io::ErrorKind::InvalidInput | io::ErrorKind::PermissionDenied
                ),
                "case: {relative:?}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn resolve_within_rejects_symlinks_that_escape_the_root() {
        use std::os::unix::fs::symlink;

        let dir = tempdir().unwrap();
        let root = dir.path().join("root");
        let outside = dir.path().join("outside");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&outside).unwrap();
        symlink(&outside, root.join("escape")).unwrap();

        let error = resolve_within(&root, "escape/new.md").unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
    }

    #[cfg(unix)]
    #[test]
    fn resolve_within_allows_symlinks_that_stay_inside_the_root() {
        use std::os::unix::fs::symlink;

        let dir = tempdir().unwrap();
        let root = dir.path().join("root");
        fs::create_dir_all(root.join("real")).unwrap();
        symlink(root.join("real"), root.join("alias")).unwrap();

        let resolved = resolve_within(&root, "alias/new.md").unwrap();

        assert_eq!(
            resolved,
            fs::canonicalize(root.join("real")).unwrap().join("new.md")
        );
    }

    #[cfg(unix)]
    #[test]
    fn resolve_within_rejects_dangling_symlinks() {
        use std::os::unix::fs::symlink;

        let dir = tempdir().unwrap();
        let root = dir.path().join("root");
        fs::create_dir(&root).unwrap();
        symlink(root.join("missing"), root.join("dangling")).unwrap();

        assert!(resolve_within(&root, "dangling").is_err());
        assert!(resolve_within(&root, "dangling/child").is_err());
    }
}

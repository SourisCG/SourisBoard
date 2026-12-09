//! Small, dependency-light filesystem helpers used by the vault and registry.
//!
//! Writes are atomic: the payload is written to a temporary file in the same
//! directory, flushed to disk, then renamed over the destination. Keeping the
//! temporary file in the destination directory guarantees the final rename
//! never crosses a filesystem boundary.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;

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
}

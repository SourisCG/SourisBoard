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

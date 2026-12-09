use std::fs;
use std::io::ErrorKind;

use souris_core::fsutil::{atomic_write, ensure_dir, read_to_string};
use tempfile::tempdir;

#[test]
fn atomic_write_creates_parent_directories() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("one/two/three/file.txt");

    atomic_write(&path, b"payload").unwrap();

    assert_eq!(read_to_string(&path).unwrap(), "payload");
}

#[test]
fn atomic_write_overwrites_existing_content_exactly() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("file.txt");
    fs::write(&path, b"a previous value that is longer").unwrap();

    atomic_write(&path, b"new").unwrap();

    assert_eq!(fs::read(&path).unwrap(), b"new");
}

#[test]
fn atomic_write_preserves_binary_content() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("image.bin");
    let bytes: Vec<u8> = (0..=255).cycle().take(4096).collect();

    atomic_write(&path, &bytes).unwrap();

    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[test]
fn atomic_write_leaves_no_temporary_files() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("file.txt");

    for value in [b"one".as_slice(), b"two".as_slice(), b"three".as_slice()] {
        atomic_write(&path, value).unwrap();
    }

    let entries: Vec<_> = fs::read_dir(dir.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(entries, vec![std::ffi::OsString::from("file.txt")]);
}

#[test]
fn atomic_write_accepts_empty_payloads() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("empty");

    atomic_write(&path, b"").unwrap();

    assert_eq!(fs::read(&path).unwrap(), Vec::<u8>::new());
}

#[test]
fn read_to_string_reports_not_found() {
    let dir = tempdir().unwrap();

    let error = read_to_string(dir.path().join("missing")).unwrap_err();

    assert_eq!(error.kind(), ErrorKind::NotFound);
}

#[test]
fn ensure_dir_creates_nested_directories_idempotently() {
    let dir = tempdir().unwrap();
    let nested = dir.path().join("a/b/c");

    ensure_dir(&nested).unwrap();
    ensure_dir(&nested).unwrap();

    assert!(nested.is_dir());
}

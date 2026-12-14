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

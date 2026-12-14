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

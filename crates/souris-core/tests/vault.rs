use std::fs;
use std::path::PathBuf;

use serde_json::json;
use souris_core::{
    default_vault_path, marker_path, validate_name, Vault, VaultError, VaultMarker, CONTENT_DIRS,
    FORMAT_VERSION, MARKER_RELATIVE_PATH,
};
use tempfile::tempdir;

const VALID_ID: &str = "00000000-0000-4000-8000-000000000001";

fn write_marker(root: &std::path::Path, marker: &serde_json::Value) {
    let path = marker_path(root);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, serde_json::to_vec_pretty(marker).unwrap()).unwrap();
}

#[test]
fn create_writes_marker_and_content_directories() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("vault");

    let vault = Vault::create(&root, "My Vault").unwrap();

    assert_eq!(vault.name(), "My Vault");
    assert_eq!(vault.path(), root);
    assert_eq!(vault.marker().format_version, FORMAT_VERSION);
    assert!(root.join(MARKER_RELATIVE_PATH).is_file());
    for content_dir in CONTENT_DIRS {
        assert!(root.join(content_dir).is_dir(), "missing {content_dir}");
    }
    assert_eq!(vault.content_dirs().len(), CONTENT_DIRS.len());
}

#[test]
fn create_uses_a_uuid_v4_identity() {
    let dir = tempdir().unwrap();
    let vault = Vault::create(dir.path().join("vault"), "Vault").unwrap();
    let id = uuid::Uuid::parse_str(vault.id()).unwrap();

    assert_eq!(id.get_version_num(), 4);
}

#[test]
fn create_trims_the_vault_name() {
    let dir = tempdir().unwrap();
    let vault = Vault::create(dir.path().join("vault"), "  Trimmed Name  ").unwrap();

    assert_eq!(vault.name(), "Trimmed Name");
    assert_eq!(vault.marker().name, "Trimmed Name");
}

#[test]
fn create_rejects_invalid_names() {
    let dir = tempdir().unwrap();
    let cases = [
        ("", "empty"),
        ("   \t\n", "whitespace only"),
        ("a/b", "forward slash"),
        ("a\\b", "backslash"),
        ("a\0b", "NUL"),
    ];

    for (name, label) in cases {
        let root = dir.path().join(format!("vault-{label}"));
        let error = Vault::create(&root, name).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "case: {label}");
        assert!(
            !root.exists(),
            "failed create must not create root: {label}"
        );
    }
}

#[test]
fn name_length_is_measured_in_characters_after_trimming() {
    let accepted = "é".repeat(120);
    let rejected = "é".repeat(121);

    assert!(validate_name(&accepted).is_ok());
    assert_eq!(validate_name(&rejected).unwrap_err().code(), "invalid_name");
    assert!(validate_name(&format!("  {accepted}  ")).is_ok());
}

#[test]
fn create_rejects_an_existing_vault() {
    let dir = tempdir().unwrap();
    Vault::create(dir.path(), "First").unwrap();

    let error = Vault::create(dir.path(), "Second").unwrap_err();

    assert_eq!(error.code(), "vault_exists");
}

#[test]
fn create_allows_existing_non_empty_directories() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("README.md"), "keep me").unwrap();

    let vault = Vault::create(dir.path(), "In a repo").unwrap();

    assert_eq!(vault.name(), "In a repo");
    assert_eq!(
        fs::read_to_string(dir.path().join("README.md")).unwrap(),
        "keep me"
    );
}

#[test]
fn create_rejects_a_file_as_root() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("file");
    fs::write(&root, "not a directory").unwrap();

    let error = Vault::create(&root, "Vault").unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
}

#[test]
fn open_reads_an_existing_vault() {
    let dir = tempdir().unwrap();
    let created = Vault::create(dir.path(), "Readable").unwrap();

    let opened = Vault::open(dir.path()).unwrap();

    assert_eq!(opened.id(), created.id());
    assert_eq!(opened.name(), "Readable");
    assert_eq!(opened.marker(), created.marker());
}

#[test]
fn open_missing_root_returns_path_not_found() {
    let dir = tempdir().unwrap();

    let error = Vault::open(dir.path().join("missing")).unwrap_err();

    assert_eq!(error.code(), "path_not_found");
}

#[test]
fn open_missing_marker_returns_vault_not_found() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("empty")).unwrap();

    let error = Vault::open(dir.path().join("empty")).unwrap_err();

    assert_eq!(error.code(), "vault_not_found");
}

#[test]
fn open_rejects_malformed_marker_json() {
    let dir = tempdir().unwrap();
    let path = marker_path(dir.path());
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, "{ this is not json").unwrap();

    let error = Vault::open(dir.path()).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
}

#[test]
fn open_rejects_unsupported_format_versions() {
    let dir = tempdir().unwrap();
    write_marker(
        dir.path(),
        &json!({ "id": VALID_ID, "name": "Vault", "formatVersion": 2 }),
    );

    let error = Vault::open(dir.path()).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
}

#[test]
fn open_rejects_empty_and_non_uuid_v4_ids() {
    let dir = tempdir().unwrap();
    let cases = [
        "",
        "   ",
        "abc",
        "00000000-0000-1000-8000-000000000001",
        "00000000-0000-4000-8000-00000000000g",
        "00000000-0000-4000-8000-000000000001-extra",
    ];

    for (index, id) in cases.iter().enumerate() {
        let root = dir.path().join(format!("id-case-{index}"));
        write_marker(
            &root,
            &json!({ "id": id, "name": "Vault", "formatVersion": 1 }),
        );
        let error = Vault::open(&root).unwrap_err();
        assert_eq!(error.code(), "invalid_vault", "case: {id:?}");
    }
}

#[test]
fn open_rejects_invalid_names() {
    let dir = tempdir().unwrap();
    let cases = [
        json!({ "id": VALID_ID, "name": "", "formatVersion": 1 }),
        json!({ "id": VALID_ID, "name": "a/b", "formatVersion": 1 }),
        json!({ "id": VALID_ID, "name": " padded ", "formatVersion": 1 }),
        json!({ "id": VALID_ID, "formatVersion": 1 }),
    ];

    for (index, marker) in cases.iter().enumerate() {
        let root = dir.path().join(format!("name-case-{index}"));
        write_marker(&root, marker);
        let error = Vault::open(&root).unwrap_err();
        assert_eq!(error.code(), "invalid_vault", "case {index}");
    }
}

#[test]
fn open_rejects_a_marker_path_that_is_a_directory() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(marker_path(dir.path())).unwrap();

    let error = Vault::open(dir.path()).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
}

#[cfg(unix)]
#[test]
fn open_rejects_a_symlinked_marker_directory() {
    use std::os::unix::fs::symlink;

    let dir = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let root = dir.path().join("vault");
    fs::create_dir(&root).unwrap();
    let real_marker_dir = outside.path().join("metadata");
    fs::create_dir(&real_marker_dir).unwrap();
    fs::write(
        real_marker_dir.join("vault.json"),
        serde_json::to_vec(&json!({
            "id": VALID_ID,
            "name": "Vault",
            "formatVersion": FORMAT_VERSION
        }))
        .unwrap(),
    )
    .unwrap();
    symlink(&real_marker_dir, root.join(".sourisboard")).unwrap();

    let error = Vault::open(&root).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
}

#[cfg(unix)]
#[test]
fn open_rejects_a_symlinked_marker_file() {
    use std::os::unix::fs::symlink;

    let dir = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let root = dir.path().join("vault");
    fs::create_dir_all(root.join(".sourisboard")).unwrap();
    let outside_marker = outside.path().join("vault.json");
    fs::write(
        &outside_marker,
        serde_json::to_vec(&json!({
            "id": VALID_ID,
            "name": "Vault",
            "formatVersion": FORMAT_VERSION
        }))
        .unwrap(),
    )
    .unwrap();
    symlink(&outside_marker, root.join(".sourisboard/vault.json")).unwrap();

    let error = Vault::open(&root).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
}

#[cfg(unix)]
#[test]
fn open_rejects_content_directories_that_symlink_outside_the_vault() {
    use std::os::unix::fs::symlink;

    let dir = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let root = dir.path().join("vault");
    Vault::create(&root, "Vault").unwrap();
    fs::remove_dir(root.join("notes")).unwrap();
    fs::create_dir(outside.path().join("notes")).unwrap();
    symlink(outside.path().join("notes"), root.join("notes")).unwrap();

    let error = Vault::open(&root).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
}

#[cfg(unix)]
#[test]
fn open_accepts_content_directories_that_symlink_inside_the_vault() {
    use std::os::unix::fs::symlink;

    let dir = tempdir().unwrap();
    let root = dir.path().join("vault");
    Vault::create(&root, "Vault").unwrap();
    fs::remove_dir(root.join("notes")).unwrap();
    fs::create_dir(root.join("real-notes")).unwrap();
    symlink(root.join("real-notes"), root.join("notes")).unwrap();

    let vault = Vault::open(&root).unwrap();

    assert_eq!(vault.name(), "Vault");
}

#[cfg(unix)]
#[test]
fn create_rejects_a_content_directory_symlink_escaping_the_root() {
    use std::os::unix::fs::symlink;

    let dir = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let root = dir.path().join("vault");
    fs::create_dir(&root).unwrap();
    fs::create_dir(outside.path().join("notes")).unwrap();
    symlink(outside.path().join("notes"), root.join("notes")).unwrap();

    let error = Vault::create(&root, "Vault").unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
    assert!(!root.join(".sourisboard/vault.json").exists());
}

#[cfg(unix)]
#[test]
fn create_and_open_store_the_canonical_root() {
    use std::os::unix::fs::symlink;

    let dir = tempdir().unwrap();
    let real = dir.path().join("real-vault");
    Vault::create(&real, "Vault").unwrap();
    let alias = dir.path().join("alias");
    symlink(&real, &alias).unwrap();

    let opened = Vault::open(&alias).unwrap();

    assert_eq!(opened.path(), fs::canonicalize(&real).unwrap());
    assert_eq!(
        opened.marker_path(),
        fs::canonicalize(&real)
            .unwrap()
            .join(".sourisboard/vault.json")
    );
}

#[cfg(unix)]
#[test]
fn create_rejects_a_symlinked_marker_directory() {
    use std::os::unix::fs::symlink;

    let dir = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let root = dir.path().join("vault");
    fs::create_dir(&root).unwrap();
    let real_marker_dir = outside.path().join("metadata");
    fs::create_dir(&real_marker_dir).unwrap();
    symlink(&real_marker_dir, root.join(".sourisboard")).unwrap();

    let error = Vault::create(&root, "Vault").unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
    assert!(!real_marker_dir.join("vault.json").exists());
}

#[test]
fn detect_and_is_vault_distinguish_presence_from_validity() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("vault");
    assert!(!Vault::is_vault(&root));
    assert!(Vault::detect(&root).is_none());

    Vault::create(&root, "Detected").unwrap();

    assert!(Vault::is_vault(&root));
    assert_eq!(Vault::detect(&root).unwrap().name(), "Detected");

    let broken = dir.path().join("broken");
    write_marker(
        &broken,
        &json!({ "id": VALID_ID, "name": "Broken", "formatVersion": 99 }),
    );
    assert!(Vault::is_vault(&broken));
    assert!(Vault::detect(&broken).is_none());
}

#[test]
fn marker_validation_is_exposed_on_the_marker() {
    let mut marker = VaultMarker::new("Valid").unwrap();
    assert!(marker.validate().is_ok());

    marker.format_version = FORMAT_VERSION + 1;
    assert_eq!(marker.validate().unwrap_err().code(), "invalid_vault");
}

#[test]
fn move_to_relocates_the_entire_vault_and_preserves_identity() {
    let source_parent = tempdir().unwrap();
    let destination_parent = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    let id = vault.id().to_owned();
    fs::write(source.join("notes/hello.md"), "hello").unwrap();

    let destination = destination_parent.path().join("destination");
    let moved = vault.move_to(&destination).unwrap();

    assert_eq!(moved.id(), id);
    assert_eq!(moved.path(), destination);
    assert!(!source.exists());
    assert_eq!(
        fs::read_to_string(destination.join("notes/hello.md")).unwrap(),
        "hello"
    );
    assert_eq!(
        Vault::open(&destination).unwrap().id(),
        id,
        "marker id must survive a move"
    );
}

#[test]
fn move_to_accepts_an_empty_destination_directory() {
    let source_parent = tempdir().unwrap();
    let destination_parent = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    let destination = destination_parent.path().join("empty");
    fs::create_dir(&destination).unwrap();

    let moved = vault.move_to(&destination).unwrap();

    assert_eq!(moved.path(), destination);
    assert_eq!(moved.name(), "Movable");
}

#[test]
fn move_to_refuses_a_non_empty_destination() {
    let source_parent = tempdir().unwrap();
    let destination_parent = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    let destination = destination_parent.path().join("occupied");
    fs::create_dir(&destination).unwrap();
    fs::write(destination.join("keep.txt"), "keep").unwrap();

    let error = vault.move_to(&destination).unwrap_err();

    assert_eq!(error.code(), "vault_exists");
    assert!(Vault::open(&source).is_ok());
    assert_eq!(
        fs::read_to_string(destination.join("keep.txt")).unwrap(),
        "keep"
    );
}

#[test]
fn move_to_refuses_a_file_destination() {
    let source_parent = tempdir().unwrap();
    let destination_parent = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    let destination = destination_parent.path().join("file");
    fs::write(&destination, "file").unwrap();

    let error = vault.move_to(&destination).unwrap_err();

    assert_eq!(error.code(), "vault_exists");
    assert!(Vault::open(&source).is_ok());
}

#[test]
fn move_to_missing_parent_returns_path_not_found() {
    let source_parent = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    let destination = source_parent.path().join("missing/nested/vault");

    let error = vault.move_to(&destination).unwrap_err();

    assert_eq!(error.code(), "path_not_found");
    assert!(Vault::open(&source).is_ok());
}

#[test]
fn move_to_the_same_path_is_rejected_without_damage() {
    let dir = tempdir().unwrap();
    let vault = Vault::create(dir.path(), "Movable").unwrap();
    let path = vault.path().to_path_buf();

    let error = vault.move_to(&path).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
    assert!(Vault::open(dir.path()).is_ok());
}

#[test]
fn move_to_a_child_of_the_vault_is_rejected() {
    let dir = tempdir().unwrap();
    let vault = Vault::create(dir.path(), "Movable").unwrap();
    let destination = dir.path().join("child");

    let error = vault.move_to(destination).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
    assert!(Vault::open(dir.path()).is_ok());
}

#[cfg(unix)]
#[test]
fn move_to_rejects_a_destination_parent_symlink_into_the_source() {
    use std::os::unix::fs::symlink;

    let source_parent = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    let link = outside.path().join("link");
    symlink(&source, &link).unwrap();
    let destination = link.join("child");

    let error = vault.move_to(&destination).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
    assert!(Vault::open(&source).is_ok());
    assert!(!source.join("child").exists());
}

#[cfg(unix)]
#[test]
fn move_to_rejects_a_destination_parent_symlink_to_the_outside() {
    use std::os::unix::fs::symlink;

    let source_parent = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    let link = source_parent.path().join("link");
    symlink(outside.path(), &link).unwrap();
    let destination = link.join("child");

    let error = vault.move_to(&destination).unwrap_err();

    assert_eq!(error.code(), "invalid_vault");
    assert!(Vault::open(&source).is_ok());
    assert!(!outside.path().join("child").exists());
}

#[cfg(unix)]
#[test]
fn move_to_rejects_dangling_symlinks_in_vault_content() {
    use std::os::unix::fs::symlink;

    let source_parent = tempdir().unwrap();
    let destination_parent = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    symlink(source.join("missing.md"), source.join("notes/dangling.md")).unwrap();
    let destination = destination_parent.path().join("moved");

    let error = vault.move_to(&destination).unwrap_err();

    assert_eq!(error.code(), "io_error");
    assert!(Vault::open(&source).is_ok());
    assert!(!destination.exists());
}

#[cfg(unix)]
#[test]
fn move_to_rejects_absolute_symlinks_in_vault_content() {
    use std::os::unix::fs::symlink;

    let source_parent = tempdir().unwrap();
    let destination_parent = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    let secret = outside.path().join("secret.md");
    fs::write(&secret, "# Secret\n").unwrap();
    symlink(&secret, source.join("notes/absolute.md")).unwrap();
    let destination = destination_parent.path().join("moved");

    let error = vault.move_to(&destination).unwrap_err();

    assert_eq!(error.code(), "io_error");
    assert!(Vault::open(&source).is_ok());
    assert!(!destination.exists());
}

#[test]
fn move_to_leaves_no_temporary_directory_behind() {
    let source_parent = tempdir().unwrap();
    let destination_parent = tempdir().unwrap();
    let source = source_parent.path().join("source");
    let vault = Vault::create(&source, "Movable").unwrap();
    let destination = destination_parent.path().join("moved");

    vault.move_to(&destination).unwrap();

    let entries: Vec<_> = fs::read_dir(destination_parent.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(entries, vec![std::ffi::OsString::from("moved")]);
}

#[test]
fn default_vault_path_ends_with_the_product_name() {
    assert!(default_vault_path().ends_with("SourisBoard"));
}

#[test]
fn every_vault_error_exposes_a_stable_code() {
    let cases = [
        (
            VaultError::VaultExists {
                path: PathBuf::from("x"),
            },
            "vault_exists",
        ),
        (
            VaultError::VaultNotFound {
                path: PathBuf::from("x"),
            },
            "vault_not_found",
        ),
        (
            VaultError::InvalidVault {
                reason: "bad".to_owned(),
            },
            "invalid_vault",
        ),
        (
            VaultError::PermissionDenied {
                path: PathBuf::from("x"),
            },
            "permission_denied",
        ),
        (
            VaultError::PathNotFound {
                path: PathBuf::from("x"),
            },
            "path_not_found",
        ),
        (
            VaultError::InvalidName {
                reason: "bad".to_owned(),
            },
            "invalid_name",
        ),
        (VaultError::Io(std::io::Error::other("boom")), "io_error"),
    ];

    for (error, expected) in cases {
        assert_eq!(error.code(), expected);
    }
}

#[cfg(target_os = "linux")]
#[test]
fn move_to_falls_back_to_a_verified_copy_across_filesystems() {
    use std::os::unix::fs::MetadataExt;

    let local = tempdir().unwrap();
    let Ok(remote) = tempfile::Builder::new()
        .prefix("sourisboard-cross-device-")
        .tempdir_in("/dev/shm")
    else {
        // /dev/shm is unavailable in some sandboxes; the rename path is
        // already covered by the other move tests.
        return;
    };
    if fs::metadata(local.path()).unwrap().dev() == fs::metadata(remote.path()).unwrap().dev() {
        // Same filesystem: fs::rename would take the fast path.
        return;
    }

    let source = local.path().join("vault");
    let vault = Vault::create(&source, "Cross Device").unwrap();
    let id = vault.id().to_owned();
    fs::write(source.join("notes/cross.md"), "across filesystems").unwrap();
    let destination = remote.path().join("moved");

    let moved = vault.move_to(&destination).unwrap();

    assert_eq!(moved.id(), id);
    assert_eq!(moved.path(), destination);
    assert!(!source.exists());
    assert_eq!(
        fs::read_to_string(destination.join("notes/cross.md")).unwrap(),
        "across filesystems"
    );
    assert_eq!(Vault::open(&destination).unwrap().id(), id);
}

#[cfg(unix)]
#[test]
fn open_maps_permission_failures() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempdir().unwrap();
    let root = dir.path().join("vault");
    Vault::create(&root, "Private").unwrap();

    let original = fs::metadata(&root).unwrap().permissions();
    let mut locked = original.clone();
    locked.set_mode(0o000);
    fs::set_permissions(&root, locked).unwrap();

    let can_still_read = fs::read_dir(&root).is_ok();
    let error = Vault::open(&root).err();

    fs::set_permissions(&root, original).unwrap();

    if can_still_read {
        // Privileged test runners bypass directory permissions.
        return;
    }
    assert_eq!(error.unwrap().code(), "permission_denied");
}

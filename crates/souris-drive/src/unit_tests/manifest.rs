use super::*;
use tempfile::tempdir;

#[test]
fn in_memory_manifest_reports_schema_version() {
    let manifest = Manifest::open_in_memory().unwrap();
    assert_eq!(manifest.schema_version().unwrap(), MANIFEST_SCHEMA_VERSION);
    assert!(manifest.list_bases().unwrap().is_empty());
    assert!(manifest.list_tombstones().unwrap().is_empty());
}

#[test]
fn base_state_round_trips_and_updates() {
    let manifest = Manifest::open_in_memory().unwrap();
    let base = BaseState::new("hash-1").with_timestamps(10, 20);
    manifest
        .put_base("Notes/a.md", &base, Some("remote-1"), 100)
        .unwrap();
    assert_eq!(manifest.get_base("Notes/a.md").unwrap(), Some(base.clone()));

    let updated = BaseState::new("hash-2");
    manifest
        .put_base("Notes/a.md", &updated, Some("remote-1"), 200)
        .unwrap();
    assert_eq!(manifest.get_base("Notes/a.md").unwrap(), Some(updated));
    assert!(manifest.remove_base("Notes/a.md").unwrap());
    assert!(!manifest.remove_base("Notes/a.md").unwrap());
    assert_eq!(manifest.get_base("Notes/a.md").unwrap(), None);
}

#[test]
fn bases_are_listed_in_deterministic_order_and_clearable() {
    let manifest = Manifest::open_in_memory().unwrap();
    manifest
        .put_base("b.md", &BaseState::new("b"), None, 1)
        .unwrap();
    manifest
        .put_base("a.md", &BaseState::new("a"), None, 1)
        .unwrap();
    let paths: Vec<_> = manifest
        .list_bases()
        .unwrap()
        .into_iter()
        .map(|(path, _)| path)
        .collect();
    assert_eq!(paths, ["a.md", "b.md"]);
    assert_eq!(manifest.clear_bases().unwrap(), 2);
    assert!(manifest.list_bases().unwrap().is_empty());
}

#[test]
fn tombstone_round_trip_and_prune() {
    let manifest = Manifest::open_in_memory().unwrap();
    let old = Tombstone::new("old.md", None, 100);
    let recent = Tombstone::new("recent.md", Some("id".to_owned()), 900);
    manifest.put_tombstone(&old).unwrap();
    manifest.put_tombstone(&recent).unwrap();

    assert_eq!(manifest.get_tombstone("old.md").unwrap(), Some(old));
    let tombstones = manifest.list_tombstones().unwrap();
    assert_eq!(tombstones.len(), 2);
    assert_eq!(
        tombstones
            .iter()
            .map(|(path, _)| path.as_str())
            .collect::<Vec<_>>(),
        ["old.md", "recent.md"]
    );

    assert_eq!(manifest.prune_tombstones(1000, 500).unwrap(), 1);
    assert!(manifest.get_tombstone("old.md").unwrap().is_none());
    assert!(manifest.remove_tombstone("recent.md").unwrap());
    assert!(!manifest.remove_tombstone("recent.md").unwrap());
}

#[test]
fn manifest_persists_across_reopen() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("sync.sqlite");
    {
        let manifest = Manifest::open(&path).unwrap();
        manifest
            .put_base(
                "Notes/persist.md",
                &BaseState::new("persisted"),
                Some("remote"),
                123,
            )
            .unwrap();
        manifest
            .put_tombstone(&Tombstone::new("Notes/gone.md", None, 456))
            .unwrap();
    }
    let reopened = Manifest::open(&path).unwrap();
    assert_eq!(
        reopened
            .get_base("Notes/persist.md")
            .unwrap()
            .unwrap()
            .content_hash
            .as_deref(),
        Some("persisted")
    );
    assert!(reopened.get_tombstone("Notes/gone.md").unwrap().is_some());
}

#[test]
fn newer_schema_is_rejected() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("newer.sqlite");
    {
        let connection = Connection::open(&path).unwrap();
        connection
            .pragma_update(None, "user_version", 99_u32)
            .unwrap();
    }
    let error = Manifest::open(&path).unwrap_err();
    assert_eq!(error.code(), "unsupported_schema");
    assert!(matches!(
        error,
        ManifestError::UnsupportedSchema {
            found: 99,
            expected: MANIFEST_SCHEMA_VERSION
        }
    ));
}

#[test]
fn invalid_paths_are_rejected_without_writes() {
    let manifest = Manifest::open_in_memory().unwrap();
    for path in ["", "../outside.md", "/absolute.md", "a/../b.md"] {
        let error = manifest
            .put_base(path, &BaseState::new("h"), None, 1)
            .unwrap_err();
        assert_eq!(error.code(), "invalid_path", "{path}");
        assert!(manifest.get_base(path).is_err());
    }
    assert!(manifest.list_bases().unwrap().is_empty());
}

#[test]
fn normalized_paths_are_stored_canonically() {
    let manifest = Manifest::open_in_memory().unwrap();
    manifest
        .put_base("./Notes//a.md", &BaseState::new("h"), None, 1)
        .unwrap();
    assert!(manifest.get_base("Notes/a.md").unwrap().is_some());
}

#[test]
fn non_database_file_surfaces_sqlite_error() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("not-db.txt");
    std::fs::write(&path, "definitely not sqlite").unwrap();
    let error = Manifest::open(&path).unwrap_err();
    assert_eq!(error.code(), "sqlite");
}

#[test]
fn now_ms_is_positive() {
    assert!(Manifest::now_ms() > 0);
}

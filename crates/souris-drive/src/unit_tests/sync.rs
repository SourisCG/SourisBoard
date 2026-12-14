use super::*;

fn at() -> OffsetDateTime {
    time::macros::datetime!(2026-12-09 12:34:56 UTC)
}

#[test]
fn unchanged_when_both_sides_match_base() {
    let base = BaseState::new("h1");
    assert_eq!(
        decide(
            LocalState::present("h1", 1),
            RemoteState::present("h1", 2),
            Some(base)
        ),
        Decision::Noop
    );
}

#[test]
fn identical_when_both_changed_to_same_content() {
    let base = BaseState::new("old");
    assert_eq!(
        decide(
            LocalState::present("new", 1),
            RemoteState::present("new", 2),
            Some(base)
        ),
        Decision::Identical
    );
}

#[test]
fn only_local_changed_uploads() {
    let base = BaseState::new("old");
    assert_eq!(
        decide(
            LocalState::present("new", 1),
            RemoteState::present("old", 2),
            Some(base)
        ),
        Decision::Upload
    );
}

#[test]
fn only_remote_changed_downloads() {
    let base = BaseState::new("old");
    assert_eq!(
        decide(
            LocalState::present("old", 1),
            RemoteState::present("new", 2),
            Some(base)
        ),
        Decision::Download
    );
}

#[test]
fn both_changed_differently_conflicts_keep_both() {
    let base = BaseState::new("old");
    assert_eq!(
        decide(
            LocalState::present("local", 1),
            RemoteState::present("remote", 2),
            Some(base)
        ),
        Decision::ConflictKeepBoth(ConflictKind::BothModified)
    );
}

#[test]
fn independently_created_different_files_conflict() {
    assert_eq!(
        decide(
            LocalState::present("local", 1),
            RemoteState::present("remote", 2),
            None
        ),
        Decision::ConflictKeepBoth(ConflictKind::BothCreatedDifferent)
    );
    assert_eq!(
        decide(
            LocalState::present("same", 1),
            RemoteState::present("same", 2),
            None
        ),
        Decision::Identical
    );
}

#[test]
fn local_only_and_remote_only_upload_or_download() {
    assert_eq!(
        decide(LocalState::present("h", 1), RemoteState::missing(), None),
        Decision::Upload
    );
    assert_eq!(
        decide(LocalState::missing(), RemoteState::present("h", 1), None),
        Decision::Download
    );
    assert_eq!(
        decide(LocalState::missing(), RemoteState::missing(), None),
        Decision::Noop
    );
    assert_eq!(
        decide(
            LocalState::missing(),
            RemoteState::missing(),
            Some(BaseState::new("h"))
        ),
        Decision::DropBase
    );
}

#[test]
fn deletion_propagates_only_when_survivor_is_unchanged() {
    let base = BaseState::new("h");
    assert_eq!(
        decide(
            LocalState::missing(),
            RemoteState::present("h", 2),
            Some(base.clone())
        ),
        Decision::DeleteRemote
    );
    assert_eq!(
        decide(
            LocalState::present("h", 1),
            RemoteState::missing(),
            Some(base)
        ),
        Decision::DeleteLocal
    );
}

#[test]
fn changed_survivors_are_never_deleted() {
    let base = BaseState::new("old");
    assert_eq!(
        decide(
            LocalState::missing(),
            RemoteState::present("new", 2),
            Some(base.clone())
        ),
        Decision::RestoreLocal
    );
    assert_eq!(
        decide(
            LocalState::present("new", 1),
            RemoteState::missing(),
            Some(base)
        ),
        Decision::ConflictKeepBoth(ConflictKind::RemoteDeletedLocalModified)
    );
}

#[test]
fn trashed_remote_is_treated_as_deleted() {
    let base = BaseState::new("h");
    assert_eq!(
        decide(
            LocalState::present("h", 1),
            RemoteState::trashed(2),
            Some(base)
        ),
        Decision::DeleteLocal
    );
    assert_eq!(
        decide(
            LocalState::present("new", 1),
            RemoteState::trashed(2),
            Some(BaseState::new("old"))
        ),
        Decision::ConflictKeepBoth(ConflictKind::RemoteDeletedLocalModified)
    );
}

#[test]
fn unknown_hashes_use_timestamps_for_base_matching() {
    let base = BaseState {
        content_hash: None,
        local_modified_ms: Some(10),
        remote_modified_ms: Some(20),
    };
    assert_eq!(
        decide(
            LocalState::present_unknown(10),
            RemoteState::present_unknown(20),
            Some(base.clone())
        ),
        Decision::Noop
    );
    assert_eq!(
        decide(
            LocalState::present_unknown(11),
            RemoteState::present_unknown(20),
            Some(base.clone())
        ),
        Decision::Upload
    );
    assert_eq!(
        decide(
            LocalState::present_unknown(10),
            RemoteState::present_unknown(21),
            Some(base)
        ),
        Decision::Download
    );
}

#[test]
fn selection_defaults_to_nothing_and_all_selects_everything() {
    assert!(!SyncSelection::default().is_selected("notes/a.md"));
    let all = SyncSelection::all();
    assert!(all.is_selected("notes/a.md"));
    assert!(all.is_selected("a.md"));
    assert!(!all.is_selected("../escape.md"));
    assert!(!all.is_selected("/absolute.md"));
}

#[test]
fn selection_roots_are_component_aware() {
    let selection = SyncSelection::new(["Notes"]);
    assert!(selection.is_selected("Notes/a.md"));
    assert!(selection.is_selected("Notes/sub/a.md"));
    assert!(!selection.is_selected("Notes2/a.md"));
    assert!(!selection.is_selected("Other/a.md"));
    assert!(selection.is_selected("Notes\\sub\\a.md"));
}

#[test]
fn selection_includes_excludes_and_precedence() {
    let selection = SyncSelection::new(["Notes"])
        .with_include(["**/*.md", "Notes/attachments/**"])
        .with_exclude(["**/private/**", "**/*.tmp"]);

    assert!(selection.is_selected("Notes/a.md"));
    assert!(selection.is_selected("Notes/sub/a.md"));
    assert!(selection.is_selected("Notes/attachments/image.png"));
    assert!(!selection.is_selected("Notes/a.txt"));
    assert!(!selection.is_selected("Notes/private/a.md"));
    assert!(!selection.is_selected("Notes/a.tmp"));
    assert!(!selection.is_selected("Other/a.md"));

    let roots_only = SyncSelection::new(["Notes"]).with_exclude(["Notes/secret/**"]);
    assert!(roots_only.is_selected("Notes/a.md"));
    assert!(!roots_only.is_selected("Notes/secret/a.md"));
}

#[test]
fn path_normalization_rejects_traversal() {
    assert_eq!(
        normalize_relative_path("./a//b/./c"),
        Some("a/b/c".to_owned())
    );
    assert_eq!(normalize_relative_path("a\\b"), Some("a/b".to_owned()));
    assert_eq!(normalize_relative_path(""), Some(String::new()));
    assert_eq!(normalize_relative_path("../a"), None);
    assert_eq!(normalize_relative_path("a/../b"), None);
    assert_eq!(normalize_relative_path("/a"), None);
    assert_eq!(normalize_relative_path("a\0b"), None);
    assert_eq!(normalize_relative_path("../../escape"), None);
    assert_eq!(normalize_relative_path("C:/Windows/System32"), None);
    assert_eq!(normalize_relative_path("notes/file:stream"), None);
    assert_eq!(normalize_relative_path("notes/trailing."), None);
    assert_eq!(normalize_relative_path("notes/trailing "), None);
    assert_eq!(normalize_relative_path("notes/CON"), None);
    assert_eq!(normalize_relative_path("notes/lpt9.md"), None);
    assert_eq!(normalize_relative_path("notes/control\u{7f}.md"), None);
}

#[test]
fn conflict_names_use_portable_timestamp_and_extension() {
    assert_eq!(
        conflict_copy_name("note.md", at()),
        "note (conflict 2026-12-09 123456).md"
    );
    assert_eq!(
        conflict_copy_name("archive.tar.gz", at()),
        "archive.tar (conflict 2026-12-09 123456).gz"
    );
    assert_eq!(
        conflict_copy_name(".env", at()),
        ".env (conflict 2026-12-09 123456)"
    );
    assert_eq!(
        conflict_copy_name("noext", at()),
        "noext (conflict 2026-12-09 123456)"
    );
}

#[test]
fn conflict_names_are_safe_on_windows_and_unix() {
    let name = conflict_copy_name("bad:name?.txt", at());
    assert_eq!(name, "bad_name_ (conflict 2026-12-09 123456).txt");
    assert!(!name.contains(':'));
    assert!(!name.contains('?'));
    assert!(!name.contains('/'));
    assert!(!name.contains('\\'));

    assert_eq!(
        conflict_copy_name("CON", at()),
        "_CON (conflict 2026-12-09 123456)"
    );
    assert_eq!(
        conflict_copy_name("lpt9.md", at()),
        "_lpt9 (conflict 2026-12-09 123456).md"
    );
    assert_eq!(
        conflict_copy_name("trailing...", at()),
        "trailing (conflict 2026-12-09 123456)"
    );
}

#[test]
fn conflict_names_are_unique_against_existing_names() {
    let base = conflict_copy_name("note.md", at());
    let unique = conflict_copy_name_unique("note.md", at(), [base.clone()]);
    assert_eq!(unique, "note (conflict 2026-12-09 123456) (2).md");

    let unique = conflict_copy_name_unique(
        "note.md",
        at(),
        [
            base.clone(),
            "note (conflict 2026-12-09 123456) (2).md".to_owned(),
        ],
    );
    assert_eq!(unique, "note (conflict 2026-12-09 123456) (3).md");

    let case_conflict = conflict_copy_name_unique("note.md", at(), [base.to_uppercase()]);
    assert_eq!(case_conflict, "note (conflict 2026-12-09 123456) (2).md");
}

#[test]
fn conflict_name_stays_within_common_filename_limit() {
    let original = format!("{}.md", "x".repeat(400));
    let name = conflict_copy_name(&original, at());
    assert!(name.len() <= 255);
    assert!(name.ends_with(".md"));

    let long_extension = format!("file.{}", "x".repeat(400));
    let name = conflict_copy_name(&long_extension, at());
    assert!(name.len() <= 255);
    assert!(name.contains(" (conflict 2026-12-09 123456)."));
}

#[test]
fn tombstones_are_ordered_pruned_and_serializable() {
    let mut tombstones = Tombstones::new();
    tombstones.insert(Tombstone::new("b.md", Some("id-b".to_owned()), 100));
    tombstones.insert(Tombstone::new("a.md", None, 200));
    assert_eq!(tombstones.len(), 2);
    assert_eq!(
        tombstones
            .iter()
            .map(|(path, _)| path.as_str())
            .collect::<Vec<_>>(),
        ["a.md", "b.md"]
    );
    assert_eq!(tombstones.prune(500, 350), 1);
    assert!(tombstones.get("b.md").is_none());
    assert!(tombstones.get("a.md").is_some());

    let json = serde_json::to_string(&tombstones).unwrap();
    let decoded: Tombstones = serde_json::from_str(&json).unwrap();
    assert_eq!(decoded, tombstones);
    assert_eq!(tombstones.remove("a.md").unwrap().path, "a.md");
    assert!(tombstones.is_empty());
}

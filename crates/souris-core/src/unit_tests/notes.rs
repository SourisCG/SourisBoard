use std::fs;

use proptest::prelude::*;
use tempfile::tempdir;

use super::*;

fn service() -> (tempfile::TempDir, NoteService) {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join(NOTES_DIR)).unwrap();
    let service = NoteService::new(dir.path()).unwrap();
    (dir, service)
}

#[test]
fn create_note_uses_the_notes_folder_and_an_h1() {
    let (dir, service) = service();

    let note = service.create_note(None, "Hello World").unwrap();

    assert_eq!(note.path, "notes/hello-world.md");
    assert_eq!(note.content, "# Hello World\n");
    assert_eq!(note.hash, hash_content("# Hello World\n"));
    assert!(dir.path().join(&note.path).is_file());
    assert!(note.mtime > 0);
}

#[test]
fn create_note_supports_nested_custom_folders() {
    let (dir, service) = service();

    let note = service
        .create_note(Some("notes/projects/alpha"), "Roadmap")
        .unwrap();

    assert_eq!(note.path, "notes/projects/alpha/roadmap.md");
    assert!(dir.path().join(&note.path).is_file());
}

#[test]
fn create_note_deduplicates_titles() {
    let (_dir, service) = service();

    let first = service.create_note(None, "Duplicate").unwrap();
    let second = service.create_note(None, "Duplicate").unwrap();
    let third = service.create_note(None, "Duplicate").unwrap();

    assert_eq!(first.path, "notes/duplicate.md");
    assert_eq!(second.path, "notes/duplicate-2.md");
    assert_eq!(third.path, "notes/duplicate-3.md");
}

#[test]
fn create_note_rejects_empty_titles() {
    let (_dir, service) = service();

    let error = service.create_note(None, "   ").unwrap_err();

    assert_eq!(error.code(), "invalid_name");
}

#[test]
fn slugify_is_unicode_aware_and_normalizes() {
    assert_eq!(slugify("  Cafe\u{301}  Menu  "), "café-menu");
    assert_eq!(slugify("ＡＢＣ"), "abc");
    assert_eq!(slugify("日本語 ノート"), "日本語-ノート");
}

#[test]
fn slugify_strips_windows_invalid_characters() {
    assert_eq!(slugify("a<b>c:d\"e/f\\g|h?i*j"), "abcdefghij");
}

#[test]
fn slugify_avoids_reserved_windows_names() {
    assert_eq!(slugify("CON"), "_con");
    assert_eq!(slugify("nul"), "_nul");
    assert_eq!(slugify("COM1"), "_com1");
    assert_eq!(slugify("LPT9"), "_lpt9");
    assert_eq!(slugify("COM10"), "com10");
}

#[test]
fn slugify_trims_trailing_dots_and_spaces() {
    assert_eq!(slugify("Title... "), "title");
    assert_eq!(
        slugify("...leading and trailing..."),
        "leading-and-trailing"
    );
}

#[test]
fn slugify_collapses_dashes_and_limits_length() {
    assert_eq!(slugify("a   ---   b"), "a-b");
    let long = "é".repeat(200);
    let slug = slugify(&long);
    assert_eq!(slug.chars().count(), MAX_SLUG_LEN);
    assert!(!slug.ends_with('-'));
}

#[test]
fn slugify_falls_back_for_punctuation_only_titles() {
    assert_eq!(slugify("***"), "untitled");
    assert_eq!(slugify(""), "untitled");
}

#[test]
fn read_note_round_trips_content_and_hash() {
    let (dir, service) = service();
    let path = dir.path().join("notes/read.md");
    fs::write(&path, "# Read\n\nBody\n").unwrap();

    let note = service.read_note("notes/read.md").unwrap();

    assert_eq!(note.path, "notes/read.md");
    assert_eq!(note.content, "# Read\n\nBody\n");
    assert_eq!(note.hash, hash_content("# Read\n\nBody\n"));
}

#[test]
fn read_note_normalizes_crlf_to_lf() {
    let (dir, service) = service();
    fs::write(dir.path().join("notes/crlf.md"), "line\r\nline\r\n").unwrap();

    let note = service.read_note("notes/crlf.md").unwrap();

    assert_eq!(note.content, "line\nline\n");
}

#[test]
fn read_missing_note_returns_path_not_found() {
    let (_dir, service) = service();

    let error = service.read_note("notes/missing.md").unwrap_err();

    assert_eq!(error.code(), "path_not_found");
}

#[test]
fn read_rejects_non_markdown_extensions() {
    let (dir, service) = service();
    fs::write(dir.path().join("notes/file.txt"), "text").unwrap();

    let error = service.read_note("notes/file.txt").unwrap_err();

    assert_eq!(error.code(), "invalid_name");
}

#[test]
fn save_note_writes_lf_and_returns_hash() {
    let (_dir, service) = service();

    let result = service
        .save_note("notes/saved.md", "one\r\ntwo\rthree\n", None)
        .unwrap();

    assert_eq!(result.path, "notes/saved.md");
    assert!(result.created);
    assert_eq!(result.hash, hash_content("one\ntwo\nthree\n"));
    assert_eq!(
        service.read_note("notes/saved.md").unwrap().content,
        "one\ntwo\nthree\n"
    );
}

#[test]
fn save_note_conflicts_when_hash_mismatches() {
    let (_dir, service) = service();
    let created = service.create_note(None, "Conflict").unwrap();

    let error = service
        .save_note(&created.path, "new", Some("not-the-hash"))
        .unwrap_err();

    assert_eq!(error.code(), "content_conflict");
    assert_eq!(
        service.read_note(&created.path).unwrap().content,
        created.content
    );
}

#[test]
fn save_note_accepts_the_current_hash() {
    let (_dir, service) = service();
    let created = service.create_note(None, "Conflict").unwrap();

    let result = service
        .save_note(
            &created.path,
            "# Conflict\n\nUpdated\n",
            Some(&created.hash),
        )
        .unwrap();

    assert!(!result.created);
    assert_eq!(result.hash, hash_content("# Conflict\n\nUpdated\n"));
}

#[test]
fn save_note_creates_missing_parent_directories() {
    let (dir, service) = service();

    let result = service
        .save_note("notes/deep/nested/new.md", "content", None)
        .unwrap();

    assert!(result.created);
    assert!(dir.path().join("notes/deep/nested/new.md").is_file());
}

#[test]
fn save_note_with_expected_hash_requires_an_existing_file() {
    let (_dir, service) = service();

    let error = service
        .save_note("notes/missing.md", "content", Some("hash"))
        .unwrap_err();

    assert_eq!(error.code(), "path_not_found");
}

#[test]
fn delete_note_moves_it_to_a_timestamped_trash_path() {
    let (dir, service) = service();
    let created = service.create_note(None, "Goodbye").unwrap();

    let deleted = service.delete_note(&created.path).unwrap();

    assert_eq!(deleted.path, created.path);
    assert!(deleted.trash_path.starts_with(".trash/"));
    assert!(deleted.trash_path.ends_with("/notes/goodbye.md"));
    assert!(!dir.path().join(&created.path).exists());
    assert_eq!(
        fs::read_to_string(dir.path().join(&deleted.trash_path)).unwrap(),
        created.content
    );
}

#[test]
fn delete_missing_note_returns_path_not_found() {
    let (_dir, service) = service();

    let error = service.delete_note("notes/missing.md").unwrap_err();

    assert_eq!(error.code(), "path_not_found");
}

#[test]
fn traversal_paths_are_rejected() {
    let (_dir, service) = service();
    let cases = [
        "../secret.md",
        "notes/../../secret.md",
        "notes/../secret.md",
        "/etc/passwd.md",
        "C:\\secret.md",
        "notes\\..\\secret.md",
    ];

    for path in cases {
        let error = service.read_note(path).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "case: {path}");
    }
}

#[test]
fn save_rejects_parent_traversal() {
    let (_dir, service) = service();

    let error = service
        .save_note("../escape.md", "content", None)
        .unwrap_err();

    assert_eq!(error.code(), "invalid_name");
}

#[test]
fn path_segments_with_trailing_dots_or_spaces_are_rejected() {
    let (_dir, service) = service();

    for path in ["notes/name.md.", "notes/name .md", "notes/name.md "] {
        let error = service.read_note(path).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "case: {path}");
    }
}

#[cfg(unix)]
#[test]
fn symlinks_escaping_the_root_are_rejected() {
    use std::os::unix::fs::symlink;

    let (dir, service) = service();
    let outside = tempdir().unwrap();
    let outside_file = outside.path().join("secret.md");
    fs::write(&outside_file, "# Secret\n").unwrap();
    symlink(&outside_file, dir.path().join("notes/escape.md")).unwrap();

    let error = service.read_note("notes/escape.md").unwrap_err();
    assert_eq!(error.code(), "invalid_name");

    let error = service
        .save_note("notes/escape.md", "changed", None)
        .unwrap_err();
    assert_eq!(error.code(), "invalid_name");
    assert_eq!(fs::read_to_string(&outside_file).unwrap(), "# Secret\n");
}

#[cfg(unix)]
#[test]
fn symlinks_inside_the_root_remain_usable() {
    use std::os::unix::fs::symlink;

    let (dir, service) = service();
    fs::write(dir.path().join("notes/real.md"), "# Real\n").unwrap();
    symlink(
        dir.path().join("notes/real.md"),
        dir.path().join("notes/link.md"),
    )
    .unwrap();

    let note = service.read_note("notes/link.md").unwrap();

    assert_eq!(note.content, "# Real\n");
}

#[cfg(unix)]
#[test]
fn save_rejects_parent_symlinks_that_escape_the_root() {
    use std::os::unix::fs::symlink;

    let (dir, service) = service();
    let outside = tempdir().unwrap();
    symlink(outside.path(), dir.path().join("notes/outside")).unwrap();

    let error = service
        .save_note("notes/outside/new.md", "content", None)
        .unwrap_err();

    assert_eq!(error.code(), "invalid_name");
    assert!(!outside.path().join("new.md").exists());
}

#[test]
fn list_notes_is_sorted_and_excludes_trash_and_hidden_directories() {
    let (dir, service) = service();
    fs::create_dir_all(dir.path().join("notes/nested")).unwrap();
    fs::create_dir_all(dir.path().join(".trash/old/notes")).unwrap();
    fs::create_dir_all(dir.path().join(".git")).unwrap();
    fs::write(dir.path().join("notes/zeta.md"), "# Zeta\n").unwrap();
    fs::write(dir.path().join("notes/nested/alpha.md"), "# Alpha\n").unwrap();
    fs::write(dir.path().join(".trash/old/notes/gone.md"), "# Gone\n").unwrap();
    fs::write(dir.path().join(".git/ignored.md"), "# Ignored\n").unwrap();

    let notes = service.list_notes().unwrap();

    let paths: Vec<_> = notes.iter().map(|note| note.path.as_str()).collect();
    assert_eq!(paths, vec!["notes/nested/alpha.md", "notes/zeta.md"]);
    assert_eq!(notes[0].title, "alpha");
    assert_eq!(notes[1].title, "zeta");
}

#[test]
fn list_notes_keeps_filename_title_over_body_h1() {
    let (dir, service) = service();
    fs::create_dir_all(dir.path().join("notes/Diciembre")).unwrap();
    fs::write(
        dir.path().join("notes/Diciembre/12 12 26.md"),
        "# Genuinamente espero seguir esto mas que el diario fisico\n\nContenido.\n",
    )
    .unwrap();

    let notes = service.list_notes().unwrap();
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0].title, "12 12 26");
}

#[test]
fn list_notes_hashes_match_read_note() {
    let (dir, service) = service();
    fs::write(dir.path().join("notes/hash.md"), "content\r\n").unwrap();

    let summary = service.list_notes().unwrap().remove(0);
    let note = service.read_note("notes/hash.md").unwrap();

    assert_eq!(summary.hash, note.hash);
    assert_eq!(summary.path, note.path);
}

#[test]
fn every_note_error_exposes_a_stable_code() {
    let cases = [
        (
            NoteError::InvalidName {
                reason: "bad".to_owned(),
            },
            "invalid_name",
        ),
        (
            NoteError::PathNotFound {
                path: PathBuf::from("x"),
            },
            "path_not_found",
        ),
        (
            NoteError::PermissionDenied {
                path: PathBuf::from("x"),
            },
            "permission_denied",
        ),
        (
            NoteError::ContentConflict {
                path: PathBuf::from("x"),
                expected: "a".to_owned(),
                actual: "b".to_owned(),
            },
            "content_conflict",
        ),
        (
            NoteError::Io {
                path: PathBuf::from("x"),
                source: io::Error::other("boom"),
            },
            "io_error",
        ),
    ];

    for (error, expected) in cases {
        assert_eq!(error.code(), expected);
    }
}

proptest! {
    #[test]
    fn slugify_always_produces_a_safe_stem(title in proptest::collection::vec(any::<char>(), 0..200)
        .prop_map(|chars| chars.into_iter().collect::<String>()))
    {
        let slug = slugify(&title);
        prop_assert!(!slug.is_empty());
        prop_assert!(slug.chars().count() <= MAX_SLUG_LEN);
        prop_assert!(!slug.starts_with(['-', '.']));
        if let Some(rest) = slug.strip_prefix('_') {
            prop_assert!(is_windows_reserved(rest));
        }
        prop_assert!(!slug.ends_with(['-', '.', '_']));
        prop_assert!(!slug.chars().any(is_invalid_filename_char));
        prop_assert!(!is_windows_reserved(&slug));
        prop_assert!(slug.to_lowercase() == slug);
    }

    #[test]
    fn round_trip_path_normalization_is_idempotent(path in "[A-Za-z0-9_./-]{1,80}") {
        let Ok(normalized) = normalize_relative_path(&path, true) else {
            return Ok(());
        };
        prop_assert_eq!(normalize_relative_path(&normalized, true).unwrap(), normalized);
    }
}

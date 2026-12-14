use super::*;
use tempfile::tempdir;

#[test]
fn client_id_validation_rejects_empty_whitespace_and_control_characters() {
    assert_eq!(
        validate_client_id("  ").unwrap_err().code,
        MISSING_CLIENT_ID
    );
    assert_eq!(validate_client_id("abc def").unwrap_err().code, DRIVE_ERROR);
    assert_eq!(
        validate_client_id("abc\ndef").unwrap_err().code,
        DRIVE_ERROR
    );
    assert_eq!(
        validate_client_id("abc\u{7f}").unwrap_err().code,
        DRIVE_ERROR
    );
    assert_eq!(
        validate_client_id("  client.apps.googleusercontent.com  ").unwrap(),
        "client.apps.googleusercontent.com"
    );
}

#[test]
fn selection_validation_is_vault_relative_and_inside_content_roots() {
    let selected = validate_selection_paths(&[
        "notes".to_owned(),
        "notes/a.md".to_owned(),
        "drawings/./board.excalidraw".to_owned(),
        "notes/a.md".to_owned(),
    ])
    .unwrap();
    assert_eq!(
        selected,
        ["notes", "notes/a.md", "drawings/board.excalidraw"]
    );

    for invalid in [
        "../notes",
        "/notes",
        "notes/../../secret",
        "",
        "index",
        ".git/config",
        "assets/a\0b",
    ] {
        assert!(
            validate_selection_paths(&[invalid.to_owned()]).is_err(),
            "{invalid}"
        );
    }
}

#[test]
fn selection_defaults_to_content_directories() {
    let settings = DriveSettings::default();
    assert_eq!(
        settings.selection_paths(),
        DEFAULT_SELECTION
            .iter()
            .map(|path| (*path).to_owned())
            .collect::<Vec<_>>()
    );
    let selection = settings.sync_selection();
    assert!(selection.is_selected("notes/a.md"));
    assert!(selection.is_selected("assets/img.png"));
    assert!(!selection.is_selected(".trash/notes/a.md"));
    assert!(!selection.is_selected(".sourisboard/vault.json"));
    assert!(!selection.is_selected("notes/.git/config"));
}

#[test]
fn settings_round_trip_uses_camel_case_and_hides_empty_fields() {
    let directory = tempdir().unwrap();
    let mut settings = DriveSettings {
        client_id: Some("client-1".to_owned()),
        account: Some("user@example.com".to_owned()),
        selection: Some(vec!["notes".to_owned()]),
        last_sync_at: Some("2026-12-09T12:00:00.000Z".to_owned()),
        ..DriveSettings::default()
    };
    settings.conflicts.push(StoredConflict {
        path: "notes/a.md".to_owned(),
        conflict_path: "notes/a (conflict 2026-12-09 123456).md".to_owned(),
        reason: "both_modified".to_owned(),
    });
    settings.save(directory.path()).unwrap();

    let raw = fs::read_to_string(settings_path(directory.path())).unwrap();
    assert!(raw.contains("\"clientId\""));
    assert!(raw.contains("\"lastSyncAt\""));
    assert!(raw.contains("\"conflictPath\""));
    assert!(!raw.contains("client_id"));

    let loaded = DriveSettings::load(directory.path());
    assert_eq!(loaded.client_id.as_deref(), Some("client-1"));
    assert_eq!(loaded.conflicts.len(), 1);
}

#[test]
fn stored_selection_is_sanitized_but_never_silently_empty() {
    let mut settings = DriveSettings {
        selection: Some(vec![
            "../escape".to_owned(),
            "notes//a.md".to_owned(),
            "unknown/a.md".to_owned(),
        ]),
        ..DriveSettings::default()
    };
    assert_eq!(settings.selection_paths(), ["notes/a.md"]);

    settings.selection = Some(vec!["../escape".to_owned()]);
    assert_eq!(
        settings.selection_paths(),
        DEFAULT_SELECTION
            .iter()
            .map(|path| (*path).to_owned())
            .collect::<Vec<_>>()
    );
}

#[test]
fn conflict_validation_rejects_traversal_drives_colons_and_tampering() {
    assert!(validate_conflict_pair(
        "notes/a.md",
        "notes/a (conflict 2026-12-09 123456).md"
    ));
    assert!(validate_conflict_pair(
        "notes/a.md",
        "notes/a (conflict 2026-12-09 123456) (2).md"
    ));
    for (path, conflict_path) in [
        ("notes/a.md", "../../escape (conflict 2026-12-09 123456).md"),
        ("notes/a.md", "C:/notes/a (conflict 2026-12-09 123456).md"),
        (
            "notes/a.md",
            "notes/file:stream (conflict 2026-12-09 123456).md",
        ),
        ("notes/a.md", "drawings/a (conflict 2026-12-09 123456).md"),
        ("notes/a.md", "notes/other (conflict 2026-12-09 123456).md"),
        ("notes/a.md", "notes/a.md"),
        ("notes/a.md", "notes/a (conflict nope).md"),
    ] {
        assert!(
            !validate_conflict_pair(path, conflict_path),
            "{path} -> {conflict_path}"
        );
    }
}

#[test]
fn tampered_drive_json_conflicts_are_dropped_on_load() {
    let directory = tempdir().unwrap();
    fs::write(
        settings_path(directory.path()),
        r#"{
            "account": "a@example.test",
            "conflicts": [
                {"path": "../../secret.md", "conflictPath": "../../secret (conflict 2026-12-09 123456).md", "reason": "both_modified"},
                {"path": "notes/a.md", "conflictPath": "notes/a (conflict 2026-12-09 123456).md", "reason": "both_modified"}
            ]
        }"#,
    )
    .unwrap();

    let loaded = DriveSettings::load(directory.path());
    assert_eq!(loaded.conflicts.len(), 1);
    assert_eq!(loaded.conflicts[0].path, "notes/a.md");
}

#[test]
fn switching_accounts_never_reuses_the_previous_root_folder() {
    let mut settings = DriveSettings {
        account: Some("old@example.test".to_owned()),
        root_folder_id: Some("old-root".to_owned()),
        selection: Some(vec!["notes".to_owned()]),
        conflicts: vec![StoredConflict {
            path: "notes/a.md".to_owned(),
            conflict_path: "notes/a (conflict 2026-12-09 123456).md".to_owned(),
            reason: "both_modified".to_owned(),
        }],
        ..DriveSettings::default()
    };

    assert_eq!(
        settings.prepare_connect("old@example.test").as_deref(),
        Some("old-root")
    );
    assert_eq!(settings.prepare_connect("new@example.test"), None);
    assert_eq!(settings.root_folder_id, None);
    assert!(settings.conflicts.is_empty());
    assert_eq!(settings.selection, None);
}

#[cfg(unix)]
#[test]
fn settings_are_private_and_symlinked_settings_are_rejected() {
    use std::os::unix::fs::PermissionsExt as _;

    let directory = tempdir().unwrap();
    let settings = DriveSettings {
        client_id: Some("client".to_owned()),
        ..DriveSettings::default()
    };
    settings.save(directory.path()).unwrap();
    let path = settings_path(directory.path());
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(
        fs::metadata(directory.path()).unwrap().permissions().mode() & 0o777,
        0o700
    );

    let outside = directory.path().join("outside.json");
    fs::write(&outside, b"{}").unwrap();
    fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink(&outside, &path).unwrap();
    assert_eq!(DriveSettings::load(directory.path()).client_id, None);
    assert!(settings.save(directory.path()).is_err());
}

#[test]
fn disconnect_clears_account_scoped_state() {
    let mut settings = DriveSettings {
        client_id: Some("client".to_owned()),
        account: Some("user@example.test".to_owned()),
        email: Some("user@example.test".to_owned()),
        root_folder_id: Some("root".to_owned()),
        selection: Some(vec!["notes".to_owned()]),
        conflicts: vec![StoredConflict {
            path: "notes/a.md".to_owned(),
            conflict_path: "notes/a (conflict 2026-12-09 123456).md".to_owned(),
            reason: "both_modified".to_owned(),
        }],
        ..DriveSettings::default()
    };

    settings.clear_account_scope();

    assert_eq!(settings.client_id.as_deref(), Some("client"));
    assert_eq!(settings.account, None);
    assert_eq!(settings.root_folder_id, None);
    assert_eq!(settings.selection, None);
    assert!(settings.conflicts.is_empty());
    assert!(settings.vault_syncs.is_empty());
}

#[test]
fn sanitize_vault_folder_name_normalizes_and_bounds() {
    assert_eq!(
        sanitize_vault_folder_name("  My / Vault\\Notes  "),
        "My - Vault-Notes"
    );
    assert_eq!(sanitize_vault_folder_name("   "), "Vault");
    assert_eq!(sanitize_vault_folder_name(".."), "Vault");
    let long = "a".repeat(200);
    assert_eq!(sanitize_vault_folder_name(&long).len(), 120);
}

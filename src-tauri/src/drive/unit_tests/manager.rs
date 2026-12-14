use std::fs;
use std::sync::Arc;

use souris_drive::TokenSet;
use tempfile::tempdir;

use super::super::credentials::MemoryClientCredentialStore;
use super::super::settings::{StoredConflict, DEFAULT_SELECTION};
use super::super::tokens::{MemoryTokenStore, TokenStore};
use super::*;

#[cfg(unix)]
#[test]
fn manifest_directories_and_databases_are_private_and_not_symlinked() {
    use std::os::unix::fs::PermissionsExt as _;

    let config = tempdir().unwrap();
    let data = tempdir().unwrap();
    let store = Arc::new(MemoryTokenStore::default());
    let credentials = Arc::new(MemoryClientCredentialStore::default());
    let manager = DriveManager::new(config.path(), data.path(), store, credentials);
    let path = manager.manifest_path("vault-1").unwrap();
    let directory = path.parent().unwrap();
    assert_eq!(
        fs::metadata(directory).unwrap().permissions().mode() & 0o777,
        0o700
    );
    apply_manifest(&path, &SyncReport::default()).unwrap();
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );

    let outside = data.path().join("outside.sqlite3");
    fs::write(&outside, b"outside").unwrap();
    fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink(&outside, &path).unwrap();
    assert!(manager.manifest_path("vault-1").is_err());
}

#[test]
fn disconnect_clears_memory_disk_and_account_scoped_state() {
    let config = tempdir().unwrap();
    let data = tempdir().unwrap();
    let store = Arc::new(MemoryTokenStore::default());
    let credentials = Arc::new(MemoryClientCredentialStore::default());
    let tokens = TokenSet::bearer("access", Some("refresh".to_owned()), None, None);
    store.save("user@example.test", &tokens).unwrap();
    let manager = DriveManager::new(config.path(), data.path(), store.clone(), credentials);
    *manager.tokens.lock().unwrap() = Some(tokens.clone());
    manager
        .mutate_settings(|settings| {
            settings.account = Some("user@example.test".to_owned());
            settings.email = Some("user@example.test".to_owned());
            settings.root_folder_id = Some("stale-root".to_owned());
            settings.selection = Some(vec!["notes".to_owned()]);
            settings.conflicts = vec![StoredConflict {
                path: "notes/a.md".to_owned(),
                conflict_path: "notes/a (conflict 2026-12-09 123456).md".to_owned(),
                reason: "both_modified".to_owned(),
            }];
        })
        .unwrap();

    manager.disconnect_local().unwrap();

    assert!(!store.contains("user@example.test"));
    assert!(manager.tokens.lock().unwrap().is_none());
    let settings = manager.settings_snapshot();
    assert_eq!(settings.account, None);
    assert_eq!(settings.root_folder_id, None);
    assert_eq!(settings.selection, None);
    assert!(settings.conflicts.is_empty());
    assert_eq!(
        manager.selection().paths,
        DEFAULT_SELECTION
            .iter()
            .map(|path| (*path).to_owned())
            .collect::<Vec<_>>()
    );
}

#[test]
fn custom_oauth_client_is_stored_only_in_the_credential_store() {
    let config = tempdir().unwrap();
    let data = tempdir().unwrap();
    let store = Arc::new(MemoryTokenStore::default());
    let credentials = Arc::new(MemoryClientCredentialStore::default());
    let manager = DriveManager::new(
        config.path(),
        data.path(),
        store.clone(),
        credentials.clone(),
    );
    store
        .save(
            DEFAULT_KEYCHAIN_ACCOUNT,
            &TokenSet::bearer("access", Some("refresh".to_owned()), None, None),
        )
        .unwrap();

    manager
        .set_custom_client("custom-client", "custom-secret")
        .unwrap();

    assert!(credentials.contains());
    assert!(!store.contains(DEFAULT_KEYCHAIN_ACCOUNT));
    assert_eq!(
        manager.oauth_credentials().unwrap(),
        ("custom-client".to_owned(), "custom-secret".to_owned())
    );
    let settings = manager.client_settings().unwrap();
    assert!(settings.client_configured);
    assert!(settings.custom_client);

    let raw = fs::read_to_string(
        config
            .path()
            .join(super::super::settings::SETTINGS_FILE_NAME),
    )
    .unwrap_or_default();
    assert!(!raw.contains("custom-client"));
    assert!(!raw.contains("custom-secret"));

    manager.clear_custom_client().unwrap();
    assert!(!credentials.contains());
    assert!(!manager.client_settings().unwrap().custom_client);
}

#[test]
fn default_import_path_uses_sanitized_vault_name() {
    let path = DriveManager::default_import_path("Work / Notes");
    assert!(path.ends_with("Work - Notes"));
}

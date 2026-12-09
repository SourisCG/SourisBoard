use std::fs;
use std::path::PathBuf;

use chrono::{DateTime, TimeZone, Utc};
use souris_core::{
    registry_path, VaultRecord, VaultRegistry, REGISTRY_FILE_NAME, REGISTRY_VERSION,
};
use tempfile::tempdir;

fn timestamp(seconds: i64) -> DateTime<Utc> {
    Utc.timestamp_opt(seconds, 0).unwrap()
}

fn record(id: &str, name: &str, opened: i64) -> VaultRecord {
    VaultRecord {
        id: id.to_owned(),
        name: name.to_owned(),
        path: PathBuf::from(id),
        created_at: timestamp(0),
        last_opened_at: timestamp(opened),
    }
}

#[test]
fn load_missing_registry_returns_empty_registry() {
    let dir = tempdir().unwrap();

    let registry = VaultRegistry::load(dir.path()).unwrap();

    assert_eq!(registry.version, REGISTRY_VERSION);
    assert!(registry.vaults.is_empty());
}

#[test]
fn registry_path_is_inside_the_config_directory() {
    let dir = tempdir().unwrap();

    assert_eq!(
        registry_path(dir.path()),
        dir.path().join(REGISTRY_FILE_NAME)
    );
    assert_eq!(
        VaultRegistry::registry_path(dir.path()),
        dir.path().join(REGISTRY_FILE_NAME)
    );
}

#[test]
fn save_then_load_round_trips_all_fields() {
    let dir = tempdir().unwrap();
    let mut registry = VaultRegistry::new();
    let record = record("vault-id", "My Vault", 42);
    registry.upsert(record.clone());

    registry.save(dir.path()).unwrap();
    let loaded = VaultRegistry::load(dir.path()).unwrap();

    assert_eq!(loaded.version, REGISTRY_VERSION);
    assert_eq!(loaded.vaults, vec![record]);
}

#[test]
fn save_creates_the_config_directory() {
    let dir = tempdir().unwrap();
    let config = dir.path().join("nested/config");
    let mut registry = VaultRegistry::new();
    registry.upsert(record("vault-id", "Vault", 1));

    registry.save(&config).unwrap();

    assert!(registry_path(&config).is_file());
}

#[test]
fn save_leaves_no_temporary_files_behind() {
    let dir = tempdir().unwrap();
    let mut registry = VaultRegistry::new();
    registry.upsert(record("vault-id", "Vault", 1));

    registry.save(dir.path()).unwrap();
    registry.save(dir.path()).unwrap();

    let entries: Vec<_> = fs::read_dir(dir.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(entries, vec![std::ffi::OsString::from(REGISTRY_FILE_NAME)]);
}

#[test]
fn load_rejects_malformed_json() {
    let dir = tempdir().unwrap();
    fs::write(registry_path(dir.path()), "{ not json").unwrap();

    let error = VaultRegistry::load(dir.path()).unwrap_err();

    assert_eq!(error.code(), "invalid_registry");
}

#[test]
fn load_defaults_missing_optional_fields() {
    let dir = tempdir().unwrap();
    fs::write(registry_path(dir.path()), "{}").unwrap();

    let registry = VaultRegistry::load(dir.path()).unwrap();

    assert_eq!(registry.version, REGISTRY_VERSION);
    assert!(registry.vaults.is_empty());
}

#[test]
fn upsert_replaces_by_id_and_returns_the_previous_record() {
    let mut registry = VaultRegistry::new();
    registry.upsert(record("same", "Old Name", 1));
    let updated = record("same", "New Name", 2);

    let previous = registry.upsert(updated.clone());

    assert_eq!(previous.unwrap().name, "Old Name");
    assert_eq!(registry.vaults.len(), 1);
    assert_eq!(registry.find("same").unwrap(), &updated);
}

#[test]
fn remove_returns_the_record_and_is_idempotent() {
    let mut registry = VaultRegistry::new();
    registry.upsert(record("vault-id", "Vault", 1));

    let removed = registry.remove("vault-id");

    assert_eq!(removed.unwrap().id, "vault-id");
    assert!(registry.remove("vault-id").is_none());
    assert!(registry.find("vault-id").is_none());
}

#[test]
fn find_and_find_by_path_locate_records() {
    let dir = tempdir().unwrap();
    let vault_dir = dir.path().join("vault");
    fs::create_dir(&vault_dir).unwrap();
    let mut registry = VaultRegistry::new();
    let mut record = record("vault-id", "Vault", 1);
    record.path = vault_dir.clone();
    registry.upsert(record);

    assert!(registry.find("vault-id").is_some());
    assert!(registry.find("missing").is_none());
    assert_eq!(registry.find_by_path(&vault_dir).unwrap().id, "vault-id");
    assert_eq!(
        registry.find_by_path(vault_dir.join(".")).unwrap().id,
        "vault-id"
    );
    assert!(registry.find_by_path(dir.path().join("other")).is_none());
}

#[test]
fn update_path_moves_the_registered_location() {
    let dir = tempdir().unwrap();
    let mut registry = VaultRegistry::new();
    registry.upsert(record("vault-id", "Vault", 1));
    let new_path = dir.path().join("new-location");

    assert!(registry.update_path("vault-id", &new_path));
    assert!(!registry.update_path("missing", &new_path));
    assert_eq!(registry.find("vault-id").unwrap().path, new_path);
}

#[test]
fn touch_updates_last_opened_and_reorders() {
    let mut registry = VaultRegistry::new();
    registry.upsert(record("first", "First", 10));
    registry.upsert(record("second", "Second", 20));
    assert_eq!(registry.vaults[0].id, "second");

    assert!(registry.touch_at("first", timestamp(30)));
    assert!(!registry.touch_at("missing", timestamp(30)));

    assert_eq!(registry.vaults[0].id, "first");
    assert_eq!(registry.vaults[0].last_opened_at, timestamp(30));
}

#[test]
fn touch_uses_the_current_clock() {
    let mut registry = VaultRegistry::new();
    registry.upsert(record("vault-id", "Vault", 1));

    assert!(registry.touch("vault-id"));

    assert!(registry.find("vault-id").unwrap().last_opened_at > timestamp(1));
}

#[test]
fn records_are_ordered_by_last_opened_then_name() {
    let mut registry = VaultRegistry::new();
    registry.vaults.push(record("old", "Zeta", 1));
    registry.vaults.push(record("alpha-b", "Alpha", 5));
    registry.vaults.push(record("new", "Beta", 10));
    registry.vaults.push(record("alpha-a", "Alpha", 5));

    registry.sort();

    let ids: Vec<_> = registry
        .vaults
        .iter()
        .map(|record| record.id.as_str())
        .collect();
    assert_eq!(ids, vec!["new", "alpha-a", "alpha-b", "old"]);
}

#[test]
fn load_applies_deterministic_ordering() {
    let dir = tempdir().unwrap();
    let registry = VaultRegistry {
        version: REGISTRY_VERSION,
        vaults: vec![
            record("old", "Old", 1),
            record("new", "New", 10),
            record("tie", "New", 10),
        ],
    };
    registry.save(dir.path()).unwrap();

    let loaded = VaultRegistry::load(dir.path()).unwrap();

    let ids: Vec<_> = loaded
        .vaults
        .iter()
        .map(|record| record.id.as_str())
        .collect();
    assert_eq!(ids, vec!["new", "tie", "old"]);
    let sorted: Vec<_> = loaded
        .sorted()
        .iter()
        .map(|record| record.id.as_str())
        .collect();
    assert_eq!(ids, sorted);
}

#[test]
fn serialized_records_are_camel_case_rfc3339() {
    let dir = tempdir().unwrap();
    let mut registry = VaultRegistry::new();
    registry.upsert(record("vault-id", "Vault", 1));
    registry.save(dir.path()).unwrap();

    let value: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(registry_path(dir.path())).unwrap()).unwrap();
    let record = &value["vaults"][0];

    assert!(record.get("createdAt").is_some());
    assert!(record.get("lastOpenedAt").is_some());
    assert!(record.get("created_at").is_none());
    let created_at = record["createdAt"].as_str().unwrap();
    assert!(DateTime::parse_from_rfc3339(created_at).is_ok());
}

#[test]
fn new_record_uses_the_current_time_for_both_timestamps() {
    let before = Utc::now();
    let record = VaultRecord::new("vault-id", "Vault", "path");

    assert!(record.created_at >= before);
    assert_eq!(record.created_at, record.last_opened_at);
}

use std::fs;
use std::path::PathBuf;

use souris_core::{
    registry_path, VaultRecord, VaultRegistry, MAX_REGISTRY_BYTES, REGISTRY_FILE_NAME,
    REGISTRY_VERSION,
};
use tempfile::tempdir;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

const ID_1: &str = "00000000-0000-4000-8000-000000000001";
const ID_2: &str = "00000000-0000-4000-8000-000000000002";

fn uuid(n: u128) -> String {
    format!("00000000-0000-4000-8000-{n:012}")
}

fn timestamp(seconds: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp(seconds).unwrap()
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

fn write_raw(dir: &std::path::Path, registry: &VaultRegistry) {
    fs::write(registry_path(dir), serde_json::to_vec(registry).unwrap()).unwrap();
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
    let record = record(ID_1, "My Vault", 42);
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
    registry.upsert(record(ID_1, "Vault", 1));

    registry.save(&config).unwrap();

    assert!(registry_path(&config).is_file());
}

#[test]
fn save_leaves_no_temporary_files_behind() {
    let dir = tempdir().unwrap();
    let mut registry = VaultRegistry::new();
    registry.upsert(record(ID_1, "Vault", 1));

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
fn load_rejects_unsupported_registry_versions() {
    let dir = tempdir().unwrap();
    let registry = VaultRegistry {
        version: REGISTRY_VERSION + 1,
        vaults: Vec::new(),
    };
    write_raw(dir.path(), &registry);

    let error = VaultRegistry::load(dir.path()).unwrap_err();

    assert_eq!(error.code(), "invalid_registry");
}

#[test]
fn load_rejects_invalid_ids() {
    let dir = tempdir().unwrap();
    let invalid_ids = [
        "",
        "abc",
        "00000000-0000-1000-8000-000000000001",
        "00000000-0000-4000-8000-00000000000g",
        "../../escape",
    ];

    for (index, id) in invalid_ids.iter().enumerate() {
        let registry = VaultRegistry {
            version: REGISTRY_VERSION,
            vaults: vec![record(id, "Vault", index as i64)],
        };
        write_raw(dir.path(), &registry);
        let error = VaultRegistry::load(dir.path()).unwrap_err();
        assert_eq!(error.code(), "invalid_registry", "case: {id:?}");
    }
}

#[test]
fn load_rejects_duplicate_ids() {
    let dir = tempdir().unwrap();
    let registry = VaultRegistry {
        version: REGISTRY_VERSION,
        vaults: vec![record(ID_1, "First", 1), record(ID_1, "Second", 2)],
    };
    write_raw(dir.path(), &registry);

    let error = VaultRegistry::load(dir.path()).unwrap_err();

    assert_eq!(error.code(), "invalid_registry");
}

#[test]
fn load_rejects_oversized_registries() {
    let dir = tempdir().unwrap();
    fs::write(
        registry_path(dir.path()),
        vec![b' '; MAX_REGISTRY_BYTES + 1],
    )
    .unwrap();

    let error = VaultRegistry::load(dir.path()).unwrap_err();

    assert_eq!(error.code(), "invalid_registry");
}

#[test]
fn save_rejects_invalid_registries() {
    let dir = tempdir().unwrap();
    let registry = VaultRegistry {
        version: REGISTRY_VERSION,
        vaults: vec![record("not-a-uuid", "Vault", 1)],
    };

    let error = registry.save(dir.path()).unwrap_err();

    assert_eq!(error.code(), "invalid_registry");
    assert!(!registry_path(dir.path()).exists());
}

#[test]
fn upsert_replaces_by_id_and_returns_the_previous_record() {
    let mut registry = VaultRegistry::new();
    registry.upsert(record(ID_1, "Old Name", 1));
    let updated = record(ID_1, "New Name", 2);

    let previous = registry.upsert(updated.clone());

    assert_eq!(previous.unwrap().name, "Old Name");
    assert_eq!(registry.vaults.len(), 1);
    assert_eq!(registry.find(ID_1).unwrap(), &updated);
}

#[test]
fn remove_returns_the_record_and_is_idempotent() {
    let mut registry = VaultRegistry::new();
    registry.upsert(record(ID_1, "Vault", 1));

    let removed = registry.remove(ID_1);

    assert_eq!(removed.unwrap().id, ID_1);
    assert!(registry.remove(ID_1).is_none());
    assert!(registry.find(ID_1).is_none());
}

#[test]
fn find_and_find_by_path_locate_records() {
    let dir = tempdir().unwrap();
    let vault_dir = dir.path().join("vault");
    fs::create_dir(&vault_dir).unwrap();
    let mut registry = VaultRegistry::new();
    let mut record = record(ID_1, "Vault", 1);
    record.path = vault_dir.clone();
    registry.upsert(record);

    assert!(registry.find(ID_1).is_some());
    assert!(registry.find("missing").is_none());
    assert_eq!(registry.find_by_path(&vault_dir).unwrap().id, ID_1);
    assert_eq!(registry.find_by_path(vault_dir.join(".")).unwrap().id, ID_1);
    assert!(registry.find_by_path(dir.path().join("other")).is_none());
}

#[test]
fn update_path_moves_the_registered_location() {
    let dir = tempdir().unwrap();
    let mut registry = VaultRegistry::new();
    registry.upsert(record(ID_1, "Vault", 1));
    let new_path = dir.path().join("new-location");

    assert!(registry.update_path(ID_1, &new_path));
    assert!(!registry.update_path("missing", &new_path));
    assert_eq!(registry.find(ID_1).unwrap().path, new_path);
}

#[test]
fn touch_updates_last_opened_and_reorders() {
    let mut registry = VaultRegistry::new();
    registry.upsert(record(ID_1, "First", 10));
    registry.upsert(record(ID_2, "Second", 20));
    assert_eq!(registry.vaults[0].id, ID_2);

    assert!(registry.touch_at(ID_1, timestamp(30)));
    assert!(!registry.touch_at("missing", timestamp(30)));

    assert_eq!(registry.vaults[0].id, ID_1);
    assert_eq!(registry.vaults[0].last_opened_at, timestamp(30));
}

#[test]
fn touch_uses_the_current_clock() {
    let mut registry = VaultRegistry::new();
    registry.upsert(record(ID_1, "Vault", 1));

    assert!(registry.touch(ID_1));

    assert!(registry.find(ID_1).unwrap().last_opened_at > timestamp(1));
}

#[test]
fn records_are_ordered_by_last_opened_then_name() {
    let old = uuid(1);
    let alpha_b = uuid(2);
    let new = uuid(3);
    let alpha_a = uuid(4);
    let mut registry = VaultRegistry::new();
    registry.vaults.push(record(&old, "Zeta", 1));
    registry.vaults.push(record(&alpha_b, "Alpha", 5));
    registry.vaults.push(record(&new, "Beta", 10));
    registry.vaults.push(record(&alpha_a, "Alpha", 5));

    registry.sort();

    let ids: Vec<_> = registry
        .vaults
        .iter()
        .map(|record| record.id.as_str())
        .collect();
    assert_eq!(
        ids,
        vec![
            new.as_str(),
            alpha_b.as_str(),
            alpha_a.as_str(),
            old.as_str()
        ]
    );
}

#[test]
fn load_applies_deterministic_ordering() {
    let dir = tempdir().unwrap();
    let old = uuid(1);
    let new = uuid(2);
    let tie = uuid(3);
    let registry = VaultRegistry {
        version: REGISTRY_VERSION,
        vaults: vec![
            record(&old, "Old", 1),
            record(&new, "New", 10),
            record(&tie, "New", 10),
        ],
    };
    registry.save(dir.path()).unwrap();

    let loaded = VaultRegistry::load(dir.path()).unwrap();

    let ids: Vec<_> = loaded
        .vaults
        .iter()
        .map(|record| record.id.as_str())
        .collect();
    assert_eq!(ids, vec![new.as_str(), tie.as_str(), old.as_str()]);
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
    registry.upsert(record(ID_1, "Vault", 1));
    registry.save(dir.path()).unwrap();

    let value: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(registry_path(dir.path())).unwrap()).unwrap();
    let record = &value["vaults"][0];

    assert!(record.get("createdAt").is_some());
    assert!(record.get("lastOpenedAt").is_some());
    assert!(record.get("created_at").is_none());
    let created_at = record["createdAt"].as_str().unwrap();
    assert!(OffsetDateTime::parse(created_at, &Rfc3339).is_ok());
    assert_eq!(created_at.len(), 24);
    assert!(created_at.ends_with("Z"));
}

#[test]
fn new_record_uses_the_current_time_for_both_timestamps() {
    let before = OffsetDateTime::now_utc();
    let record = VaultRecord::new(ID_1, "Vault", "path");

    assert!(record.created_at >= before);
    assert_eq!(record.created_at, record.last_opened_at);
}

#[test]
fn validate_checks_version_ids_and_duplicates() {
    assert!(VaultRegistry::new().validate().is_ok());

    let mut registry = VaultRegistry::new();
    registry.upsert(record(ID_1, "Vault", 1));
    assert!(registry.validate().is_ok());

    registry.vaults.push(record(ID_1, "Duplicate", 2));
    assert_eq!(registry.validate().unwrap_err().code(), "invalid_registry");

    let mut registry = VaultRegistry::new();
    registry.version = REGISTRY_VERSION + 1;
    assert_eq!(registry.validate().unwrap_err().code(), "invalid_registry");
}

use tempfile::tempdir;
use time::OffsetDateTime;

use super::*;

fn timestamp(seconds: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp(seconds).unwrap()
}

const ID_A: &str = "00000000-0000-4000-8000-000000000001";
const ID_B: &str = "00000000-0000-4000-8000-000000000002";

fn record(id: &str, name: &str, seconds: i64) -> VaultRecord {
    VaultRecord {
        id: id.to_owned(),
        name: name.to_owned(),
        path: PathBuf::from(format!("/vaults/{id}")),
        created_at: timestamp(seconds),
        last_opened_at: timestamp(seconds),
    }
}

#[test]
fn save_and_load_round_trip() {
    let dir = tempdir().unwrap();
    let mut registry = VaultRegistry::new();
    registry.upsert(record(ID_B, "Beta", 20));
    registry.upsert(record(ID_A, "Alpha", 10));

    registry.save(dir.path()).unwrap();
    let loaded = VaultRegistry::load(dir.path()).unwrap();

    assert_eq!(loaded, registry);
}

#[test]
fn save_is_deterministic_regardless_of_insertion_order() {
    let dir_a = tempdir().unwrap();
    let dir_b = tempdir().unwrap();
    let mut first = VaultRegistry::new();
    let mut second = VaultRegistry::new();
    first.upsert(record(ID_A, "Alpha", 10));
    first.upsert(record(ID_B, "Beta", 20));
    second.upsert(record(ID_B, "Beta", 20));
    second.upsert(record(ID_A, "Alpha", 10));

    first.save(dir_a.path()).unwrap();
    second.save(dir_b.path()).unwrap();

    assert_eq!(
        fs::read(registry_path(dir_a.path())).unwrap(),
        fs::read(registry_path(dir_b.path())).unwrap()
    );
}

use std::path::PathBuf;

use chrono::{TimeZone, Utc};
use souris_core::{VaultMarker, VaultRecord, VaultRegistry, REGISTRY_VERSION};

#[test]
fn marker_json_format_is_stable() {
    let marker = VaultMarker {
        id: "00000000-0000-4000-8000-000000000001".to_owned(),
        name: "My Vault".to_owned(),
        format_version: 1,
    };

    let json = serde_json::to_string_pretty(&marker).unwrap();

    insta::assert_snapshot!(json, @r#"
{
  "id": "00000000-0000-4000-8000-000000000001",
  "name": "My Vault",
  "formatVersion": 1
}
"#);
}

#[test]
fn marker_json_round_trips() {
    let json = r#"{
        "id": "abc",
        "name": "Round Trip",
        "formatVersion": 1
    }"#;

    let marker: VaultMarker = serde_json::from_str(json).unwrap();

    assert_eq!(marker.id, "abc");
    assert_eq!(marker.name, "Round Trip");
    assert_eq!(marker.format_version, 1);
    assert_eq!(serde_json::to_value(&marker).unwrap()["formatVersion"], 1);
}

#[test]
fn registry_json_format_is_stable() {
    let first = VaultRecord {
        id: "alpha-id".to_owned(),
        name: "Alpha".to_owned(),
        path: PathBuf::from("alpha"),
        created_at: Utc.timestamp_opt(1_767_323_045, 0).unwrap(),
        last_opened_at: Utc.timestamp_opt(1_767_323_106, 0).unwrap(),
    };
    let second = VaultRecord {
        id: "beta-id".to_owned(),
        name: "Beta".to_owned(),
        path: PathBuf::from("beta"),
        created_at: Utc.timestamp_opt(1_767_323_045, 0).unwrap(),
        last_opened_at: Utc.timestamp_opt(1_767_323_045, 0).unwrap(),
    };
    let registry = VaultRegistry {
        version: REGISTRY_VERSION,
        vaults: vec![first, second],
    };

    let json = serde_json::to_string_pretty(&registry).unwrap();

    insta::assert_snapshot!(json, @r#"
{
  "version": 1,
  "vaults": [
    {
      "id": "alpha-id",
      "name": "Alpha",
      "path": "alpha",
      "createdAt": "2026-01-02T03:04:05Z",
      "lastOpenedAt": "2026-01-02T03:05:06Z"
    },
    {
      "id": "beta-id",
      "name": "Beta",
      "path": "beta",
      "createdAt": "2026-01-02T03:04:05Z",
      "lastOpenedAt": "2026-01-02T03:04:05Z"
    }
  ]
}
"#);
}

#[test]
fn registry_json_round_trips_rfc3339_timestamps() {
    let json = r#"{
        "version": 1,
        "vaults": [{
            "id": "abc",
            "name": "Vault",
            "path": "vault",
            "createdAt": "2026-01-02T03:04:05Z",
            "lastOpenedAt": "2026-01-02T04:05:06+02:00"
        }]
    }"#;

    let registry: VaultRegistry = serde_json::from_str(json).unwrap();

    assert_eq!(registry.vaults[0].created_at.timestamp(), 1_767_323_045);
    assert_eq!(registry.vaults[0].last_opened_at.timestamp(), 1_767_319_506);
}

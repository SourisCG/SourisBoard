use std::path::PathBuf;

use proptest::prelude::*;
use souris_core::{VaultMarker, VaultRecord, VaultRegistry, REGISTRY_VERSION};
use time::macros::datetime;
use time::OffsetDateTime;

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
        created_at: datetime!(2026-01-02 03:04:05.123 UTC),
        last_opened_at: datetime!(2026-01-02 03:05:06.789 UTC),
    };
    let second = VaultRecord {
        id: "beta-id".to_owned(),
        name: "Beta".to_owned(),
        path: PathBuf::from("beta"),
        created_at: datetime!(2026-01-02 03:04:05.123 UTC),
        last_opened_at: datetime!(2026-01-02 03:04:05.123 UTC),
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
      "createdAt": "2026-01-02T03:04:05.123Z",
      "lastOpenedAt": "2026-01-02T03:05:06.789Z"
    },
    {
      "id": "beta-id",
      "name": "Beta",
      "path": "beta",
      "createdAt": "2026-01-02T03:04:05.123Z",
      "lastOpenedAt": "2026-01-02T03:04:05.123Z"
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

    assert_eq!(
        registry.vaults[0].created_at.unix_timestamp(),
        1_767_323_045
    );
    assert_eq!(
        registry.vaults[0].last_opened_at.unix_timestamp(),
        1_767_319_506
    );
}

#[test]
fn chrono_era_submillisecond_timestamps_still_deserialize() {
    let json = r#"{
        "version": 1,
        "vaults": [{
            "id": "abc",
            "name": "Vault",
            "path": "vault",
            "createdAt": "2026-01-02T03:04:05.123456789Z",
            "lastOpenedAt": "2026-01-02T04:05:06.123456+02:00"
        }]
    }"#;

    let registry: VaultRegistry = serde_json::from_str(json).unwrap();

    assert_eq!(registry.vaults[0].created_at.nanosecond(), 123_456_789);
    assert_eq!(
        registry.vaults[0].last_opened_at.unix_timestamp(),
        1_767_319_506
    );
}

proptest! {
    #[test]
    fn timestamps_serialize_as_utc_with_exactly_milliseconds(
        millis in -62_135_596_800_000i64..=253_402_300_799_999i64
    ) {
        let timestamp = OffsetDateTime::from_unix_timestamp_nanos(
            i128::from(millis) * 1_000_000,
        ).unwrap();
        let record = VaultRecord {
            id: "alpha-id".to_owned(),
            name: "Alpha".to_owned(),
            path: PathBuf::from("alpha"),
            created_at: timestamp,
            last_opened_at: timestamp,
        };

        let value = serde_json::to_value(&record).unwrap();
        let text = value["createdAt"].as_str().unwrap();
        let bytes = text.as_bytes();
        prop_assert_eq!(bytes[text.len() - 5], b'.');
        prop_assert!(bytes[text.len() - 4..text.len() - 1]
            .iter()
            .all(u8::is_ascii_digit));
        prop_assert_eq!(bytes[text.len() - 1], b'Z');

        let parsed: VaultRecord = serde_json::from_value(value).unwrap();
        prop_assert_eq!(parsed.created_at, timestamp);
    }
}

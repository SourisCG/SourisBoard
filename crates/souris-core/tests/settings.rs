//! TDD Red tests for the Rust port of `src/lib/collabSettings.ts`.
//!
//! Expected public API:
//!
//! ```ignore
//! pub const SETTINGS_FILE_NAME: &str = "settings.json";
//! pub const MAX_COLLAB_IDENTITY_NAME_LENGTH: usize = 40;
//!
//! pub struct CollabIdentity {
//!     pub id: String,
//!     pub name: String,
//!     pub color: String,
//! }
//!
//! pub struct AppSettings {
//!     pub collab_identity: CollabIdentity,
//!     pub collab_base_url: Option<String>,
//! }
//!
//! pub fn load_app_settings(config_dir: impl AsRef<std::path::Path>) -> AppSettings;
//! pub fn save_app_settings(
//!     config_dir: impl AsRef<std::path::Path>,
//!     settings: &AppSettings,
//! ) -> Result<(), SettingsError>;
//! ```
//!
//! Corrupt settings are preserved in a sibling file whose name starts with
//! `settings.json.corrupt`, fresh defaults are written, and the recovered
//! settings are returned (so the next load reads the recovered file).
//! Settings are serialized with `camelCase` keys: `collabIdentity` and
//! `collabBaseUrl`.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use souris_core::settings::{load_app_settings, save_app_settings, AppSettings, CollabIdentity};
use tempfile::tempdir;

fn settings_path(dir: &Path) -> PathBuf {
    dir.join("settings.json")
}

fn is_hex_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value[1..].chars().all(|ch| ch.is_ascii_hexdigit())
}

fn assert_valid_guest(identity: &CollabIdentity) {
    assert!(!identity.id.trim().is_empty(), "identity id is empty");
    let suffix = identity
        .name
        .strip_prefix("Guest ")
        .unwrap_or_else(|| panic!("unexpected guest name: {:?}", identity.name));
    assert_eq!(suffix.len(), 4, "guest number must be four digits");
    assert!(
        suffix.chars().all(|ch| ch.is_ascii_digit()),
        "guest number is not numeric: {suffix:?}"
    );
    assert!(
        is_hex_color(&identity.color),
        "invalid identity color: {:?}",
        identity.color
    );
}

fn valid_identity() -> CollabIdentity {
    CollabIdentity {
        id: "00000000-0000-4000-8000-000000000001".to_owned(),
        name: "Ada Lovelace".to_owned(),
        color: "#00b5ff".to_owned(),
    }
}

fn write_raw_settings(dir: &Path, value: Value) {
    fs::create_dir_all(dir).unwrap();
    fs::write(settings_path(dir), value.to_string()).unwrap();
}

fn raw_settings_with_url(url: &str) -> Value {
    json!({
        "collabIdentity": {
            "id": "00000000-0000-4000-8000-000000000001",
            "name": "Ada Lovelace",
            "color": "#123456"
        },
        "collabBaseUrl": url
    })
}

fn find_corrupt_backup(dir: &Path) -> Option<PathBuf> {
    fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .find(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("settings.json.corrupt"))
        })
}

#[test]
fn missing_settings_produce_defaults_with_a_generated_identity() {
    let dir = tempdir().unwrap();

    let settings = load_app_settings(dir.path());

    assert_valid_guest(&settings.collab_identity);
    assert_eq!(settings.collab_base_url, None);
}

#[test]
fn settings_round_trip_through_an_atomic_save() {
    let dir = tempdir().unwrap();
    let settings = AppSettings {
        collab_identity: valid_identity(),
        collab_base_url: Some("https://collab.example.com".to_owned()),
    };

    save_app_settings(dir.path(), &settings).unwrap();

    assert!(settings_path(dir.path()).is_file());
    assert_eq!(load_app_settings(dir.path()), settings);
}

#[test]
fn settings_round_trip_a_localhost_http_base_url() {
    let dir = tempdir().unwrap();
    let settings = AppSettings {
        collab_identity: valid_identity(),
        collab_base_url: Some("http://localhost:8787".to_owned()),
    };

    save_app_settings(dir.path(), &settings).unwrap();

    assert_eq!(load_app_settings(dir.path()), settings);
}

#[test]
fn saving_clamps_the_display_name_and_normalizes_the_base_url() {
    let dir = tempdir().unwrap();
    let settings = AppSettings {
        collab_identity: CollabIdentity {
            name: format!("  {}  ", "A".repeat(80)),
            ..valid_identity()
        },
        collab_base_url: Some("  https://collab.example.com/some/path?x=1#hash  ".to_owned()),
    };

    save_app_settings(dir.path(), &settings).unwrap();
    let loaded = load_app_settings(dir.path());

    assert_eq!(loaded.collab_identity.name, "A".repeat(40));
    assert_eq!(
        loaded.collab_base_url.as_deref(),
        Some("https://collab.example.com")
    );
}

#[test]
fn saving_rejects_an_insecure_non_local_base_url() {
    let dir = tempdir().unwrap();
    let settings = AppSettings {
        collab_identity: valid_identity(),
        collab_base_url: Some("http://collab.example.com".to_owned()),
    };

    save_app_settings(dir.path(), &settings).unwrap();
    let loaded = load_app_settings(dir.path());

    assert_eq!(loaded.collab_base_url, None);
}

#[test]
fn loading_clamps_a_stored_display_name() {
    let dir = tempdir().unwrap();
    write_raw_settings(
        dir.path(),
        json!({
            "collabIdentity": {
                "id": "user-1",
                "name": format!("  {}  ", "A".repeat(50)),
                "color": "#123456"
            },
            "collabBaseUrl": "http://localhost:8787"
        }),
    );

    let loaded = load_app_settings(dir.path());

    assert_eq!(loaded.collab_identity.id, "user-1");
    assert_eq!(loaded.collab_identity.name, "A".repeat(40));
    assert_eq!(loaded.collab_identity.color, "#123456");
    assert_eq!(
        loaded.collab_base_url.as_deref(),
        Some("http://localhost:8787")
    );
}

#[test]
fn loading_regenerates_an_invalid_identity_but_keeps_a_valid_url() {
    let dir = tempdir().unwrap();
    write_raw_settings(
        dir.path(),
        json!({
            "collabIdentity": { "id": "", "name": "   ", "color": "not-a-color" },
            "collabBaseUrl": "https://collab.example.com"
        }),
    );

    let loaded = load_app_settings(dir.path());

    assert_valid_guest(&loaded.collab_identity);
    assert_ne!(loaded.collab_identity.id, "u");
    assert_eq!(
        loaded.collab_base_url.as_deref(),
        Some("https://collab.example.com")
    );
}

#[test]
fn corrupt_settings_are_backed_up_and_recovered() {
    let dir = tempdir().unwrap();
    let corrupt = "{ this is definitely not valid JSON";
    fs::create_dir_all(dir.path()).unwrap();
    fs::write(settings_path(dir.path()), corrupt).unwrap();

    let recovered = load_app_settings(dir.path());

    assert_valid_guest(&recovered.collab_identity);
    assert_eq!(recovered.collab_base_url, None);

    let backup = find_corrupt_backup(dir.path()).expect("corrupt settings backup");
    assert_eq!(fs::read_to_string(backup).unwrap(), corrupt);
    assert_eq!(
        load_app_settings(dir.path()),
        recovered,
        "recovered settings must be persisted"
    );
}

#[test]
fn collab_base_url_validation_accepts_secure_and_local_urls() {
    let cases = [
        (
            "https://collab.example.com",
            Some("https://collab.example.com"),
        ),
        (
            "  https://collab.example.com  ",
            Some("https://collab.example.com"),
        ),
        (
            "https://example.com/path/ignored",
            Some("https://example.com"),
        ),
        ("http://localhost:8787", Some("http://localhost:8787")),
        ("http://127.0.0.1:8787", Some("http://127.0.0.1:8787")),
        ("http://[::1]:8787", Some("http://[::1]:8787")),
    ];

    let dir = tempdir().unwrap();
    for (input, expected) in cases {
        write_raw_settings(dir.path(), raw_settings_with_url(input));
        let loaded = load_app_settings(dir.path());

        assert_eq!(
            loaded.collab_base_url.as_deref(),
            expected,
            "input: {input:?}"
        );
    }
}

#[test]
fn collab_base_url_validation_rejects_blank_insecure_and_malformed_urls() {
    let cases = [
        "",
        "   ",
        "collab.example.com",
        "ftp://collab.example.com",
        "mailto:admin@example.com",
        "http://collab.example.com",
        "http://192.168.1.20:8787",
        "ws://collab.example.com",
        "wss://collab.example.com",
        "https://",
        "not a url",
        "javascript:alert(1)",
        "https://user:pass@collab.example.com",
    ];

    let dir = tempdir().unwrap();
    for input in cases {
        write_raw_settings(dir.path(), raw_settings_with_url(input));
        let loaded = load_app_settings(dir.path());

        assert_eq!(
            loaded.collab_base_url, None,
            "expected rejection for: {input:?}"
        );
    }
}

#[test]
fn a_missing_base_url_stays_unset() {
    let dir = tempdir().unwrap();
    write_raw_settings(
        dir.path(),
        json!({
            "collabIdentity": {
                "id": "00000000-0000-4000-8000-000000000001",
                "name": "Ada Lovelace",
                "color": "#123456"
            }
        }),
    );

    assert_eq!(load_app_settings(dir.path()).collab_base_url, None);
}

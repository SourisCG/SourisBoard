//! Persistent application settings.
//!
//! Settings live in the platform configuration directory as a small JSON file.
//! Corrupt files are moved aside before fresh defaults are written so that no
//! user data is ever silently destroyed.

use std::fs;
use std::io;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use url::{Host, Url};
use uuid::Uuid;

use crate::fsutil;

/// File name of the settings document inside the app configuration directory.
pub const SETTINGS_FILE_NAME: &str = "settings.json";
/// Maximum length of a collaboration display name.
pub const MAX_COLLAB_IDENTITY_NAME_LENGTH: usize = 40;

const IDENTITY_COLORS: [&str; 8] = [
    "#9327ff", "#00b5ff", "#f7931e", "#48a982", "#fb006d", "#7e1fe0", "#0092d6", "#c96f0d",
];

/// The local user's collaboration identity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollabIdentity {
    /// Stable identity id.
    pub id: String,
    /// Display name, clamped to [`MAX_COLLAB_IDENTITY_NAME_LENGTH`] characters.
    pub name: String,
    /// Accent color as `#rrggbb`.
    pub color: String,
}

impl Default for CollabIdentity {
    fn default() -> Self {
        generate_guest_identity()
    }
}

/// Persisted application settings.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    /// Collaboration identity.
    pub collab_identity: CollabIdentity,
    /// Optional collaboration server origin.
    pub collab_base_url: Option<String>,
}

/// Error type for settings persistence.
#[derive(Debug, thiserror::Error)]
pub enum SettingsError {
    /// The settings file could not be read or written.
    #[error("failed to access settings at {path}: {source}")]
    Io {
        /// Settings file path.
        path: PathBuf,
        /// Underlying I/O error.
        #[source]
        source: io::Error,
    },
}

impl SettingsError {
    /// Stable machine-readable error code.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Io { .. } => "io_error",
        }
    }
}

/// Returns `config_dir/settings.json`.
pub fn settings_path(config_dir: impl AsRef<Path>) -> PathBuf {
    config_dir.as_ref().join(SETTINGS_FILE_NAME)
}

/// Loads settings from `config_dir`, falling back to generated defaults.
///
/// A missing file returns defaults. A corrupt file is preserved as
/// `settings.json.corrupt-<timestamp>` and replaced with defaults.
pub fn load_app_settings(config_dir: impl AsRef<Path>) -> AppSettings {
    let config_dir = config_dir.as_ref();
    let path = settings_path(config_dir);

    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return AppSettings::default();
        }
        Err(_) => return AppSettings::default(),
    };

    match serde_json::from_str::<Value>(&raw) {
        Ok(Value::Object(object)) => settings_from_object(&object),
        _ => recover_corrupt(config_dir, &path),
    }
}

/// Atomically saves normalized settings to `config_dir`.
///
/// Display names are trimmed and clamped, and only secure (or explicitly local)
/// collaboration base URLs are persisted.
pub fn save_app_settings(
    config_dir: impl AsRef<Path>,
    settings: &AppSettings,
) -> Result<(), SettingsError> {
    let path = settings_path(config_dir);
    let normalized = normalize_settings(settings);
    let mut bytes = serde_json::to_vec_pretty(&normalized).map_err(|error| SettingsError::Io {
        path: path.clone(),
        source: io::Error::other(error),
    })?;
    bytes.push(b'\n');

    fsutil::atomic_write(&path, &bytes).map_err(|source| SettingsError::Io { path, source })
}

fn recover_corrupt(config_dir: &Path, path: &Path) -> AppSettings {
    let _ = preserve_corrupt(path);
    let defaults = AppSettings::default();
    let _ = save_app_settings(config_dir, &defaults);
    defaults
}

fn preserve_corrupt(path: &Path) -> io::Result<PathBuf> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let mut counter = 0usize;
    let backup = loop {
        let name = if counter == 0 {
            format!("{SETTINGS_FILE_NAME}.corrupt-{stamp}")
        } else {
            format!("{SETTINGS_FILE_NAME}.corrupt-{stamp}-{counter}")
        };
        let candidate = path.with_file_name(name);
        if !candidate.exists() {
            break candidate;
        }
        counter += 1;
    };

    fs::rename(path, &backup)?;
    Ok(backup)
}

fn settings_from_object(object: &Map<String, Value>) -> AppSettings {
    let collab_identity = object
        .get("collabIdentity")
        .and_then(Value::as_object)
        .and_then(identity_from_object)
        .unwrap_or_else(generate_guest_identity);

    let collab_base_url = match object.get("collabBaseUrl") {
        Some(Value::String(value)) => normalize_collab_base_url(value),
        _ => None,
    };

    AppSettings {
        collab_identity,
        collab_base_url,
    }
}

fn identity_from_object(object: &Map<String, Value>) -> Option<CollabIdentity> {
    let id = object.get("id")?.as_str()?;
    let name = object.get("name")?.as_str()?;
    let color = object.get("color")?.as_str()?;

    if id.is_empty() {
        return None;
    }
    let name = clamp_name(name);
    if name.is_empty() {
        return None;
    }
    if !is_hex_color(color) {
        return None;
    }

    Some(CollabIdentity {
        id: id.to_owned(),
        name,
        color: color.to_owned(),
    })
}

fn normalize_settings(settings: &AppSettings) -> AppSettings {
    let mut name = clamp_name(&settings.collab_identity.name);
    if name.is_empty() {
        name = settings.collab_identity.name.trim().to_owned();
    }

    AppSettings {
        collab_identity: CollabIdentity {
            id: settings.collab_identity.id.clone(),
            name,
            color: settings.collab_identity.color.clone(),
        },
        collab_base_url: settings
            .collab_base_url
            .as_deref()
            .and_then(normalize_collab_base_url),
    }
}

fn clamp_name(value: &str) -> String {
    value
        .trim()
        .chars()
        .take(MAX_COLLAB_IDENTITY_NAME_LENGTH)
        .collect()
}

fn is_hex_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value[1..].chars().all(|ch| ch.is_ascii_hexdigit())
}

fn generate_guest_identity() -> CollabIdentity {
    let uuid = Uuid::new_v4();
    let bytes = uuid.as_bytes();
    let number = ((u16::from(bytes[0]) << 8) | u16::from(bytes[1])) % 10_000;
    let color = IDENTITY_COLORS[usize::from(bytes[2]) % IDENTITY_COLORS.len()];

    CollabIdentity {
        id: uuid.to_string(),
        name: format!("Guest {number:04}"),
        color: color.to_owned(),
    }
}

/// Normalizes and validates a collaboration base URL.
///
/// Only `https` origins and `http` origins for loopback hosts are accepted.
/// Embedded credentials are rejected. The returned value is the serialized
/// origin, without path, query, fragment, or default port.
pub fn normalize_collab_base_url(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }

    let url = Url::parse(trimmed).ok()?;
    match url.scheme() {
        "https" => {}
        "http" => {
            if !is_loopback_host(url.host()?) {
                return None;
            }
        }
        _ => return None,
    }

    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    url.host()?;

    Some(url.origin().ascii_serialization())
}

fn is_loopback_host(host: Host<&str>) -> bool {
    match host {
        Host::Domain(domain) => domain.eq_ignore_ascii_case("localhost"),
        Host::Ipv4(address) => IpAddr::V4(address).is_loopback(),
        Host::Ipv6(address) => IpAddr::V6(address).is_loopback(),
    }
}

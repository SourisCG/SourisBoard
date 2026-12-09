use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use souris_drive::{normalize_relative_path, SyncSelection};

use super::error::{DriveFailure, DRIVE_ERROR, MISSING_CLIENT_ID};

pub(crate) const DEFAULT_SELECTION: [&str; 4] = ["notes", "drawings", "canvases", "assets"];
pub(crate) const CONTENT_ROOTS: [&str; 4] = ["notes", "drawings", "canvases", "assets"];
pub(crate) const SETTINGS_FILE_NAME: &str = "drive.json";

const MAX_CLIENT_ID_LEN: usize = 4096;
const MAX_SELECTION_PATHS: usize = 512;
const MAX_SELECTION_PATH_LEN: usize = 1024;

pub(crate) const DEFAULT_EXCLUDES: [&str; 14] = [
    ".git/**",
    "**/.git/**",
    ".trash/**",
    "**/.trash/**",
    ".sourisboard/**",
    "**/.sourisboard/**",
    ".cache/**",
    "**/.cache/**",
    "**/node_modules/**",
    "**/.DS_Store",
    "**/Thumbs.db",
    "**/*.sqlite",
    "**/*.sqlite3",
    "**/*.tmp",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StoredConflict {
    pub path: String,
    pub conflict_path: String,
    pub reason: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct DriveSettings {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root_folder_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selection: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quota_used: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quota_total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_sync_at: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conflicts: Vec<StoredConflict>,
}

impl DriveSettings {
    pub(crate) fn load(config_dir: &Path) -> Self {
        let path = settings_path(config_dir);
        match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|error| {
                eprintln!(
                    "failed to parse Drive settings at {}: {error}",
                    path.display()
                );
                Self::default()
            }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Self::default(),
            Err(error) => {
                eprintln!(
                    "failed to read Drive settings at {}: {error}",
                    path.display()
                );
                Self::default()
            }
        }
    }

    pub(crate) fn save(&self, config_dir: &Path) -> Result<(), DriveFailure> {
        let path = settings_path(config_dir);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                DriveFailure::io(format!(
                    "failed to create Drive settings directory: {error}"
                ))
            })?;
        }
        let body = serde_json::to_vec_pretty(self).map_err(|error| {
            DriveFailure::io(format!("failed to encode Drive settings: {error}"))
        })?;
        let temp = path.with_extension(format!("json.tmp-{}", std::process::id()));
        {
            let mut file = fs::File::create(&temp).map_err(|error| {
                DriveFailure::io(format!("failed to create Drive settings: {error}"))
            })?;
            file.write_all(&body).map_err(|error| {
                DriveFailure::io(format!("failed to write Drive settings: {error}"))
            })?;
            file.sync_all().ok();
        }
        fs::rename(&temp, &path).map_err(|error| {
            let _ = fs::remove_file(&temp);
            DriveFailure::io(format!("failed to replace Drive settings: {error}"))
        })
    }

    pub(crate) fn selection_paths(&self) -> Vec<String> {
        match &self.selection {
            Some(paths) => sanitize_stored_selection(paths),
            None => DEFAULT_SELECTION
                .iter()
                .map(|path| (*path).to_owned())
                .collect(),
        }
    }

    pub(crate) fn sync_selection(&self) -> SyncSelection {
        SyncSelection::new(self.selection_paths()).with_exclude(DEFAULT_EXCLUDES)
    }

    pub(crate) fn conflict(&self, path: &str) -> Option<&StoredConflict> {
        self.conflicts.iter().find(|conflict| conflict.path == path)
    }

    pub(crate) fn upsert_conflicts(&mut self, conflicts: Vec<StoredConflict>) {
        for conflict in conflicts {
            match self
                .conflicts
                .iter_mut()
                .find(|existing| existing.path == conflict.path)
            {
                Some(existing) => *existing = conflict,
                None => self.conflicts.push(conflict),
            }
        }
        self.conflicts
            .sort_by(|left, right| left.path.cmp(&right.path));
    }

    pub(crate) fn remove_conflict(&mut self, path: &str) -> Option<StoredConflict> {
        let index = self
            .conflicts
            .iter()
            .position(|conflict| conflict.path == path)?;
        Some(self.conflicts.remove(index))
    }
}

pub(crate) fn settings_path(config_dir: &Path) -> PathBuf {
    config_dir.join(SETTINGS_FILE_NAME)
}

pub(crate) fn validate_client_id(value: &str) -> Result<String, DriveFailure> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(DriveFailure::new(
            MISSING_CLIENT_ID,
            "client id must not be empty",
        ));
    }
    if trimmed.len() > MAX_CLIENT_ID_LEN {
        return Err(DriveFailure::new(DRIVE_ERROR, "client id is too long"));
    }
    if trimmed
        .chars()
        .any(|character| character.is_whitespace() || character.is_control())
    {
        return Err(DriveFailure::new(
            DRIVE_ERROR,
            "client id must not contain whitespace or control characters",
        ));
    }
    Ok(trimmed.to_owned())
}

pub(crate) fn validate_selection_paths(paths: &[String]) -> Result<Vec<String>, DriveFailure> {
    if paths.len() > MAX_SELECTION_PATHS {
        return Err(DriveFailure::new(
            DRIVE_ERROR,
            "selection contains too many paths",
        ));
    }
    let mut selected = Vec::with_capacity(paths.len());
    for raw in paths {
        if raw.len() > MAX_SELECTION_PATH_LEN {
            return Err(DriveFailure::new(DRIVE_ERROR, "selection path is too long"));
        }
        let Some(normalized) = normalize_relative_path(raw) else {
            return Err(DriveFailure::new(
                DRIVE_ERROR,
                format!("selection path is not vault-relative: {raw}"),
            ));
        };
        if normalized.is_empty() {
            return Err(DriveFailure::new(
                DRIVE_ERROR,
                "selection paths must not be empty",
            ));
        }
        if normalized.chars().any(|character| character.is_control()) {
            return Err(DriveFailure::new(
                DRIVE_ERROR,
                "selection path contains control characters",
            ));
        }
        let root = normalized.split('/').next().unwrap_or_default();
        if !CONTENT_ROOTS.contains(&root) {
            return Err(DriveFailure::new(
                DRIVE_ERROR,
                format!("selection path must be under notes, drawings, canvases, or assets: {raw}"),
            ));
        }
        if !selected.contains(&normalized) {
            selected.push(normalized);
        }
    }
    Ok(selected)
}

fn sanitize_stored_selection(paths: &[String]) -> Vec<String> {
    let mut selected = Vec::with_capacity(paths.len());
    for raw in paths {
        let Some(normalized) = normalize_relative_path(raw) else {
            continue;
        };
        if normalized.is_empty() {
            continue;
        }
        let root = normalized.split('/').next().unwrap_or_default();
        if !CONTENT_ROOTS.contains(&root) {
            continue;
        }
        if !selected.contains(&normalized) {
            selected.push(normalized);
        }
    }
    if selected.is_empty() && !paths.is_empty() {
        DEFAULT_SELECTION
            .iter()
            .map(|path| (*path).to_owned())
            .collect()
    } else {
        selected
    }
}

#[cfg(test)]
mod tests {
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
            conflict_path: "notes/a (conflict).md".to_owned(),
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
}

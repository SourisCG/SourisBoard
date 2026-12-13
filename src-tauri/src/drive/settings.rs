use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use souris_drive::{normalize_relative_path, SyncSelection};
use time::OffsetDateTime;

use super::error::{DriveFailure, DRIVE_ERROR, MISSING_CLIENT_ID};
use super::fs_safe;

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

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct VaultDriveSync {
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_name: Option<String>,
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
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub vault_syncs: BTreeMap<String, VaultDriveSync>,
}

impl DriveSettings {
    pub(crate) fn load(config_dir: &Path) -> Self {
        let path = settings_path(config_dir);
        if fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
            eprintln!(
                "refusing to load symlinked Drive settings at {}",
                path.display()
            );
            return Self::default();
        }
        match fs::read(&path) {
            Ok(bytes) => {
                let mut settings: Self = serde_json::from_slice(&bytes).unwrap_or_else(|error| {
                    eprintln!(
                        "failed to parse Drive settings at {}: {error}",
                        path.display()
                    );
                    Self::default()
                });
                settings.sanitize_conflicts();
                settings
            }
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
        let body = serde_json::to_vec_pretty(self).map_err(|error| {
            DriveFailure::io(format!("failed to encode Drive settings: {error}"))
        })?;
        fs_safe::write_private_file(&path, &body)
    }

    fn sanitize_conflicts(&mut self) {
        self.conflicts
            .retain(|conflict| validate_conflict_pair(&conflict.path, &conflict.conflict_path));
        self.conflicts
            .sort_by(|left, right| left.path.cmp(&right.path));
    }

    pub(crate) fn prepare_connect(&mut self, account: &str) -> Option<String> {
        let same_account = self.account.as_deref() == Some(account);
        if !same_account {
            self.root_folder_id = None;
            self.conflicts.clear();
            self.selection = None;
            self.last_sync_at = None;
            self.vault_syncs.clear();
        }
        same_account.then(|| self.root_folder_id.clone()).flatten()
    }

    pub(crate) fn clear_account_scope(&mut self) {
        self.account = None;
        self.email = None;
        self.root_folder_id = None;
        self.selection = None;
        self.quota_used = None;
        self.quota_total = None;
        self.last_sync_at = None;
        self.conflicts.clear();
        self.vault_syncs.clear();
    }

    pub(crate) fn is_vault_sync_enabled(&self, vault_id: &str) -> bool {
        self.vault_syncs
            .get(vault_id)
            .is_some_and(|entry| entry.enabled)
    }

    pub(crate) fn vault_folder_id(&self, vault_id: &str) -> Option<&str> {
        self.vault_syncs
            .get(vault_id)
            .and_then(|entry| entry.folder_id.as_deref())
    }

    pub(crate) fn set_vault_sync(&mut self, vault_id: &str, enabled: bool) {
        let entry = self.vault_syncs.entry(vault_id.to_owned()).or_default();
        entry.enabled = enabled;
    }

    pub(crate) fn set_vault_folder(
        &mut self,
        vault_id: &str,
        folder_id: String,
        folder_name: String,
    ) {
        let entry = self.vault_syncs.entry(vault_id.to_owned()).or_default();
        entry.folder_id = Some(folder_id);
        entry.folder_name = Some(folder_name);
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
        self.conflicts.iter().find(|conflict| {
            conflict.path == path && validate_conflict_pair(&conflict.path, &conflict.conflict_path)
        })
    }

    pub(crate) fn upsert_conflicts(&mut self, conflicts: Vec<StoredConflict>) {
        for conflict in conflicts {
            if !validate_conflict_pair(&conflict.path, &conflict.conflict_path) {
                continue;
            }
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

/// Validates a stored conflict pair: both paths must be safe vault-relative
/// paths under the same content root and parent, and the copy must use the
/// generated conflict naming pattern.
pub(crate) fn validate_conflict_pair(path: &str, conflict_path: &str) -> bool {
    let Some(path) = normalize_relative_path(path).filter(|path| !path.is_empty()) else {
        return false;
    };
    let Some(conflict_path) =
        normalize_relative_path(conflict_path).filter(|path| !path.is_empty())
    else {
        return false;
    };
    if path == conflict_path {
        return false;
    }
    let path_root = path.split('/').next().unwrap_or_default();
    let conflict_root = conflict_path.split('/').next().unwrap_or_default();
    if !CONTENT_ROOTS.contains(&path_root) || path_root != conflict_root {
        return false;
    }
    if parent_relative(&path) != parent_relative(&conflict_path) {
        return false;
    }
    is_conflict_copy_name(file_name(&path), file_name(&conflict_path))
}

fn parent_relative(path: &str) -> &str {
    path.rsplit_once('/')
        .map(|(parent, _)| parent)
        .unwrap_or("")
}

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn is_conflict_copy_name(original: &str, name: &str) -> bool {
    let (stem, _extension) = split_extension(name);
    let stem = strip_unique_counter(stem);
    let Some(index) = stem.rfind(" (conflict ") else {
        return false;
    };
    if index == 0 {
        return false;
    }
    let expected = souris_drive::conflict_copy_name(original, OffsetDateTime::UNIX_EPOCH);
    let expected_prefix = expected.split(" (conflict ").next().unwrap_or_default();
    if stem[..index] != *expected_prefix {
        return false;
    }
    is_conflict_timestamp(&stem[index + " (conflict ".len()..])
}

fn split_extension(name: &str) -> (&str, Option<&str>) {
    match name.rfind('.') {
        Some(index) if index > 0 && index + 1 < name.len() => {
            (&name[..index], Some(&name[index + 1..]))
        }
        _ => (name, None),
    }
}

fn strip_unique_counter(stem: &str) -> &str {
    let Some(open) = stem.rfind(" (") else {
        return stem;
    };
    let Some(counter) = stem[open + 2..].strip_suffix(')') else {
        return stem;
    };
    if counter.is_empty() || !counter.chars().all(|character| character.is_ascii_digit()) {
        return stem;
    }
    &stem[..open]
}

fn is_conflict_timestamp(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 18 || bytes[17] != b')' {
        return false;
    }
    let digits_at = |indices: &[usize]| indices.iter().all(|index| bytes[*index].is_ascii_digit());
    if !digits_at(&[0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 13, 14, 15, 16]) {
        return false;
    }
    if bytes[4] != b'-' || bytes[7] != b'-' || bytes[10] != b' ' {
        return false;
    }
    let parse = |start: usize| -> Option<u32> {
        std::str::from_utf8(&bytes[start..start + 2])
            .ok()?
            .parse()
            .ok()
    };
    let month = parse(5).unwrap_or(0);
    let day = parse(8).unwrap_or(0);
    let hour = parse(11).unwrap_or(0);
    let minute = parse(13).unwrap_or(0);
    let second = parse(15).unwrap_or(0);
    (1..=12).contains(&month) && (1..=31).contains(&day) && hour < 24 && minute < 60 && second < 60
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

pub(crate) fn sanitize_vault_folder_name(name: &str) -> String {
    let mut cleaned = String::with_capacity(name.len().min(120));
    let mut last_space = false;
    for ch in name.trim().chars() {
        let mapped = if ch == '/' || ch == '\\' || ch.is_control() {
            '-'
        } else {
            ch
        };
        if mapped.is_whitespace() {
            if !last_space {
                cleaned.push(' ');
                last_space = true;
            }
        } else {
            cleaned.push(mapped);
            last_space = false;
        }
        if cleaned.chars().count() >= 120 {
            break;
        }
    }
    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        "Vault".to_owned()
    } else {
        trimmed.to_owned()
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
}

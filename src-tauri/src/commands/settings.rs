use std::path::Path;

use souris_core::{load_app_settings, save_app_settings as persist_app_settings, AppSettings};
use tauri::State;

use crate::dto::{AppSettingsDto, SaveAppSettingsInput};
use crate::state::AppState;

fn load_settings(config_dir: &Path) -> AppSettingsDto {
    AppSettingsDto::from(&load_app_settings(config_dir))
}

fn store_settings(config_dir: &Path, settings: SaveAppSettingsInput) -> Result<(), String> {
    let settings = AppSettings::from(settings);
    persist_app_settings(config_dir, &settings).map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub(crate) fn get_app_settings(state: State<'_, AppState>) -> Result<AppSettingsDto, String> {
    Ok(load_settings(state.config_dir()))
}

#[tauri::command]
pub(crate) fn save_app_settings(
    settings: SaveAppSettingsInput,
    state: State<'_, AppState>,
) -> Result<(), String> {
    store_settings(state.config_dir(), settings)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::*;
    use crate::dto::CollabIdentityDto;

    fn identity() -> CollabIdentityDto {
        CollabIdentityDto {
            id: "00000000-0000-4000-8000-000000000001".to_owned(),
            name: "Ada Lovelace".to_owned(),
            color: "#00b5ff".to_owned(),
        }
    }

    #[test]
    fn missing_settings_load_defaults_with_an_identity() {
        let dir = tempdir().unwrap();

        let settings = load_settings(dir.path());

        assert_eq!(settings.base_url, None);
        assert!(!settings.identity.id.is_empty());
        assert!(!settings.identity.name.is_empty());
        assert!(settings.identity.color.starts_with('#'));
    }

    #[test]
    fn save_and_load_round_trip_through_the_config_dir() {
        let dir = tempdir().unwrap();
        let input = SaveAppSettingsInput {
            base_url: Some("https://collab.example.com".to_owned()),
            identity: identity(),
        };

        store_settings(dir.path(), input.clone()).unwrap();
        assert!(dir.path().join("settings.json").is_file());

        let loaded = load_settings(dir.path());
        assert_eq!(loaded.base_url, input.base_url);
        assert_eq!(loaded.identity, input.identity);
    }

    #[test]
    fn save_normalizes_the_base_url_and_clamps_the_name() {
        let dir = tempdir().unwrap();
        let input = SaveAppSettingsInput {
            base_url: Some("  https://collab.example.com/path?x=1#hash  ".to_owned()),
            identity: CollabIdentityDto {
                name: format!("  {}  ", "A".repeat(80)),
                ..identity()
            },
        };

        store_settings(dir.path(), input).unwrap();
        let loaded = load_settings(dir.path());

        assert_eq!(
            loaded.base_url.as_deref(),
            Some("https://collab.example.com")
        );
        assert_eq!(loaded.identity.name, "A".repeat(40));
    }

    #[test]
    fn save_rejects_an_insecure_remote_base_url() {
        let dir = tempdir().unwrap();
        let input = SaveAppSettingsInput {
            base_url: Some("http://collab.example.com".to_owned()),
            identity: identity(),
        };

        store_settings(dir.path(), input).unwrap();

        assert_eq!(load_settings(dir.path()).base_url, None);
    }

    #[test]
    fn corrupt_settings_are_recovered_and_preserved() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path()).unwrap();
        fs::write(dir.path().join("settings.json"), "{not json").unwrap();

        let loaded = load_settings(dir.path());

        assert_eq!(loaded.base_url, None);
        assert!(!loaded.identity.id.is_empty());
        assert!(fs::read_dir(dir.path())
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| entry
                .file_name()
                .to_string_lossy()
                .starts_with("settings.json.corrupt")));
    }
}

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
#[path = "unit_tests/settings.rs"]
mod tests;

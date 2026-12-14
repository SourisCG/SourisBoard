use std::path::PathBuf;

use serde::Serialize;
use souris_core::Vault;
use tauri::{AppHandle, Emitter, State};

use crate::dto::VaultSummary;
use crate::state::{run_blocking, vault_error};
use crate::AppState;

use super::dto::{
    ConflictDto, DriveRemoteVaultDto, DriveSelectionDto, DriveSettingsDto, DriveStatusDto,
    DriveSyncPreviewDto, DriveVaultSyncDto,
};
use super::error::{self, DRIVE_ERROR};
use super::manager::DriveManager;
use super::oauth::SystemBrowserOpener;
use super::settings::sanitize_vault_folder_name;
use super::sync::{SyncMode, SyncReport};

#[tauri::command]
pub(crate) fn drive_get_settings(state: State<'_, AppState>) -> Result<DriveSettingsDto, String> {
    state
        .drive
        .client_settings()
        .map_err(|error| error.code.to_owned())
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) fn drive_set_custom_client(
    client_id: String,
    client_secret: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .drive
        .set_custom_client(&client_id, &client_secret)
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) fn drive_clear_custom_client(state: State<'_, AppState>) -> Result<(), String> {
    state
        .drive
        .clear_custom_client()
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) async fn drive_connect(state: State<'_, AppState>) -> Result<DriveStatusDto, String> {
    state
        .drive
        .connect(&SystemBrowserOpener)
        .await
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) async fn drive_disconnect(state: State<'_, AppState>) -> Result<(), String> {
    state
        .drive
        .disconnect()
        .await
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) fn drive_status(state: State<'_, AppState>) -> Result<DriveStatusDto, String> {
    Ok(state.drive.status())
}

#[tauri::command]
pub(crate) fn drive_get_selection(state: State<'_, AppState>) -> Result<DriveSelectionDto, String> {
    Ok(state.drive.selection())
}

#[tauri::command]
pub(crate) fn drive_set_selection(
    paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<DriveSelectionDto, String> {
    state
        .drive
        .set_selection(&paths)
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) fn drive_get_vault_sync(
    state: State<'_, AppState>,
) -> Result<DriveVaultSyncDto, String> {
    let active = state
        .lock_active()
        .map_err(|_| error::IO_ERROR.to_owned())?;
    let active = active.as_ref().ok_or_else(|| error::IO_ERROR.to_owned())?;
    Ok(state.drive.vault_sync_status(
        active.vault.id(),
        active.vault.name(),
        &active.vault.path().to_string_lossy(),
    ))
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) fn drive_set_vault_sync(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<DriveVaultSyncDto, String> {
    let (vault_id, vault_name, vault_path) = {
        let active = state
            .lock_active()
            .map_err(|_| error::IO_ERROR.to_owned())?;
        let active = active.as_ref().ok_or_else(|| error::IO_ERROR.to_owned())?;
        (
            active.vault.id().to_owned(),
            active.vault.name().to_owned(),
            active.vault.path().to_string_lossy().into_owned(),
        )
    };
    state
        .drive
        .set_vault_sync(&vault_id, &vault_name, &vault_path, enabled)
        .map_err(|error| error.code.to_owned())
}

fn refresh_downloaded_notes(app: &AppHandle, state: &AppState, report: &SyncReport) {
    let md_paths: Vec<String> = report
        .base_puts
        .iter()
        .map(|put| put.path.clone())
        .chain(report.base_removes.iter().cloned())
        .chain(
            report
                .new_conflicts
                .iter()
                .map(|conflict| conflict.conflict_path.clone()),
        )
        .filter(|path| path.to_ascii_lowercase().ends_with(".md"))
        .collect();
    if md_paths.is_empty() {
        return;
    }
    let mut synced = false;
    let _ = state.with_active(|active| {
        let root = active.vault.path().to_path_buf();
        for path in &md_paths {
            if active.index.sync_note_path(&root, path).is_ok() {
                synced = true;
            }
        }
        Ok(())
    });
    if synced {
        #[derive(Clone, Serialize)]
        #[serde(rename_all = "camelCase")]
        struct VaultChangedPayload {
            paths: Vec<String>,
        }
        let _ = app.emit("vault://changed", VaultChangedPayload { paths: md_paths });
    }
}

fn active_vault_context(state: &AppState) -> Result<(PathBuf, String, String), String> {
    let active = state
        .lock_active()
        .map_err(|_| error::IO_ERROR.to_owned())?;
    let active = active.as_ref().ok_or_else(|| error::IO_ERROR.to_owned())?;
    Ok((
        active.vault.path().to_path_buf(),
        active.vault.id().to_owned(),
        active.vault.name().to_owned(),
    ))
}

#[tauri::command]
pub(crate) async fn drive_sync_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DriveStatusDto, String> {
    let manager = state.drive.clone();
    let (vault_root, vault_id, vault_name) = active_vault_context(state.inner())?;
    let (status, report) = manager
        .sync_now(app.clone(), vault_root, vault_id, vault_name)
        .await
        .map_err(|error| error.code.to_owned())?;
    refresh_downloaded_notes(&app, state.inner(), &report);
    Ok(status)
}

#[tauri::command]
pub(crate) async fn drive_preview_sync(
    state: State<'_, AppState>,
) -> Result<DriveSyncPreviewDto, String> {
    let manager = state.drive.clone();
    let (vault_root, vault_id, vault_name) = active_vault_context(state.inner())?;
    manager
        .preview_sync(vault_root, vault_id, vault_name)
        .await
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) async fn drive_pull_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DriveStatusDto, String> {
    let manager = state.drive.clone();
    let (vault_root, vault_id, vault_name) = active_vault_context(state.inner())?;
    let (status, report) = manager
        .sync_with_mode(
            app.clone(),
            vault_root,
            vault_id,
            vault_name,
            SyncMode::PullOnly,
        )
        .await
        .map_err(|error| error.code.to_owned())?;
    refresh_downloaded_notes(&app, state.inner(), &report);
    Ok(status)
}

#[tauri::command]
pub(crate) async fn drive_push_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DriveStatusDto, String> {
    let manager = state.drive.clone();
    let (vault_root, vault_id, vault_name) = active_vault_context(state.inner())?;
    let (status, _) = manager
        .sync_with_mode(app, vault_root, vault_id, vault_name, SyncMode::PushOnly)
        .await
        .map_err(|error| error.code.to_owned())?;
    Ok(status)
}

#[tauri::command]
pub(crate) async fn drive_download_file(
    app: AppHandle,
    path: String,
    state: State<'_, AppState>,
) -> Result<DriveStatusDto, String> {
    let manager = state.drive.clone();
    let (vault_root, vault_id, vault_name) = active_vault_context(state.inner())?;
    let (status, report) = manager
        .download_file(app.clone(), vault_root, vault_id, vault_name, path)
        .await
        .map_err(|error| error.code.to_owned())?;
    refresh_downloaded_notes(&app, state.inner(), &report);
    Ok(status)
}

#[tauri::command]
pub(crate) async fn drive_list_remote_vaults(
    state: State<'_, AppState>,
) -> Result<Vec<DriveRemoteVaultDto>, String> {
    state
        .drive
        .list_remote_vaults()
        .await
        .map_err(|error| error.code.to_owned())
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) fn drive_default_import_path(vault_name: String) -> String {
    DriveManager::default_import_path(&vault_name)
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn drive_import_vault(
    app: AppHandle,
    folder_id: String,
    vault_name: String,
    local_path: String,
    state: State<'_, AppState>,
) -> Result<VaultSummary, String> {
    let clean_folder_id = folder_id.trim().to_owned();
    let clean_name = sanitize_vault_folder_name(&vault_name);
    if clean_folder_id.is_empty() {
        return Err(DRIVE_ERROR.to_owned());
    }

    let app_state = state.inner().clone();
    let path_for_create = local_path.clone();
    let name_for_create = clean_name.clone();
    let summary = run_blocking(move || {
        let vault = match Vault::open(&path_for_create) {
            Ok(existing) => existing,
            Err(_) => Vault::create(&path_for_create, &name_for_create).map_err(vault_error)?,
        };
        let summary = app_state.register_vault(&vault)?;
        app_state.activate(vault, summary.clone())?;
        Ok(summary)
    })
    .await?;

    state
        .drive
        .link_remote_vault(&summary.id, clean_folder_id, clean_name.clone())
        .map_err(|error| error.code.to_owned())?;

    let (_, report) = state
        .drive
        .sync_with_mode(
            app.clone(),
            PathBuf::from(&summary.path),
            summary.id.clone(),
            clean_name,
            SyncMode::PullOnly,
        )
        .await
        .map_err(|error| error.code.to_owned())?;
    refresh_downloaded_notes(&app, state.inner(), &report);
    Ok(summary)
}

#[tauri::command]
pub(crate) fn drive_get_conflicts(state: State<'_, AppState>) -> Result<Vec<ConflictDto>, String> {
    Ok(state.drive.conflicts())
}

#[tauri::command]
pub(crate) async fn drive_resolve_conflict(
    app: AppHandle,
    path: String,
    resolution: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<ConflictDto>, String> {
    let manager = state.drive.clone();
    let (vault_root, vault_id, vault_name) = active_vault_context(state.inner())?;
    manager
        .resolve(app, vault_root, vault_id, vault_name, path, resolution)
        .await
        .map_err(|error| error.code.to_owned())
}

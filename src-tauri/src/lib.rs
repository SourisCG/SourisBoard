use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use chrono::SecondsFormat;
use serde::Serialize;
use souris_core::{default_vault_path, Vault, VaultError, VaultRecord, VaultRegistry};
use tauri::{Manager, State};

const ERROR_IO: &str = "io_error";
const ERROR_VAULT_NOT_FOUND: &str = "vault_not_found";

struct AppState {
    config_dir: PathBuf,
    registry: Mutex<VaultRegistry>,
    active_vault: Mutex<Option<VaultSummary>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultSummary {
    id: String,
    name: String,
    path: String,
    last_opened_at: String,
}

impl From<&VaultRecord> for VaultSummary {
    fn from(record: &VaultRecord) -> Self {
        Self {
            id: record.id.clone(),
            name: record.name.clone(),
            path: path_string(&record.path),
            last_opened_at: record
                .last_opened_at
                .to_rfc3339_opts(SecondsFormat::AutoSi, true),
        }
    }
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn vault_error(error: VaultError) -> String {
    error.code().to_owned()
}

fn lock_registry(state: &AppState) -> Result<MutexGuard<'_, VaultRegistry>, String> {
    state.registry.lock().map_err(|_| ERROR_IO.to_owned())
}

fn lock_active(state: &AppState) -> Result<MutexGuard<'_, Option<VaultSummary>>, String> {
    state.active_vault.lock().map_err(|_| ERROR_IO.to_owned())
}

fn save_registry(state: &AppState, registry: &VaultRegistry) -> Result<(), String> {
    registry.save(&state.config_dir).map_err(|error| {
        eprintln!("failed to save vault registry: {error}");
        ERROR_IO.to_owned()
    })
}

fn canonical_path(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

fn register_vault(
    state: &AppState,
    registry: &mut VaultRegistry,
    vault: &Vault,
) -> Result<VaultSummary, String> {
    let path = canonical_path(vault.path());
    let record = match registry.find(vault.id()) {
        Some(existing) => {
            let mut record = existing.clone();
            record.name = vault.name().to_owned();
            record.path = path;
            record
        }
        None => VaultRecord::new(vault.id(), vault.name(), path),
    };
    registry.upsert(record);
    registry.touch(vault.id());
    save_registry(state, registry)?;
    registry
        .find(vault.id())
        .map(VaultSummary::from)
        .ok_or_else(|| ERROR_IO.to_owned())
}

fn set_active(state: &AppState, summary: &VaultSummary) -> Result<(), String> {
    *lock_active(state)? = Some(summary.clone());
    Ok(())
}

fn load_registry(config_dir: &Path) -> VaultRegistry {
    match VaultRegistry::load(config_dir) {
        Ok(registry) => registry,
        Err(error) => {
            eprintln!("failed to load vault registry: {error}");
            VaultRegistry::new()
        }
    }
}

#[tauri::command]
fn get_default_vault_path() -> Result<String, String> {
    Ok(path_string(&default_vault_path()))
}

#[tauri::command]
fn list_vaults(state: State<'_, AppState>) -> Result<Vec<VaultSummary>, String> {
    let registry = lock_registry(state.inner())?;
    Ok(registry
        .sorted()
        .into_iter()
        .map(VaultSummary::from)
        .collect())
}

#[tauri::command]
fn create_vault(
    path: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<VaultSummary, String> {
    let state = state.inner();
    let vault = Vault::create(path, &name).map_err(vault_error)?;
    let summary = {
        let mut registry = lock_registry(state)?;
        register_vault(state, &mut registry, &vault)?
    };
    set_active(state, &summary)?;
    Ok(summary)
}

#[tauri::command]
fn open_vault(path: String, state: State<'_, AppState>) -> Result<VaultSummary, String> {
    let state = state.inner();
    let vault = Vault::open(path).map_err(vault_error)?;
    let summary = {
        let mut registry = lock_registry(state)?;
        register_vault(state, &mut registry, &vault)?
    };
    set_active(state, &summary)?;
    Ok(summary)
}

#[tauri::command]
fn remove_vault(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let state = state.inner();
    {
        let mut registry = lock_registry(state)?;
        if registry.remove(&id).is_none() {
            return Err(ERROR_VAULT_NOT_FOUND.to_owned());
        }
        save_registry(state, &registry)?;
    }

    let mut active = lock_active(state)?;
    if active.as_ref().is_some_and(|vault| vault.id == id) {
        *active = None;
    }
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
fn move_vault(
    id: String,
    new_path: String,
    state: State<'_, AppState>,
) -> Result<VaultSummary, String> {
    let state = state.inner();
    let summary = {
        let mut registry = lock_registry(state)?;
        let record = registry
            .find(&id)
            .cloned()
            .ok_or_else(|| ERROR_VAULT_NOT_FOUND.to_owned())?;
        let vault = Vault::open(&record.path).map_err(vault_error)?;
        let moved = vault.move_to(new_path).map_err(vault_error)?;
        if !registry.update_path(&id, canonical_path(moved.path())) {
            return Err(ERROR_VAULT_NOT_FOUND.to_owned());
        }
        save_registry(state, &registry)?;
        registry
            .find(&id)
            .map(VaultSummary::from)
            .ok_or_else(|| ERROR_VAULT_NOT_FOUND.to_owned())?
    };
    set_active(state, &summary)?;
    Ok(summary)
}

#[tauri::command]
fn get_active_vault(state: State<'_, AppState>) -> Result<Option<VaultSummary>, String> {
    Ok(lock_active(state.inner())?.clone())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let registry = load_registry(&config_dir);
            app.manage(AppState {
                config_dir,
                registry: Mutex::new(registry),
                active_vault: Mutex::new(None),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_default_vault_path,
            list_vaults,
            create_vault,
            open_vault,
            remove_vault,
            move_vault,
            get_active_vault
        ])
        .run(tauri::generate_context!())
        .expect("failed to run SourisBoard");
}

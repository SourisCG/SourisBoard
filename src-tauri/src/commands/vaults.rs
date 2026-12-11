use souris_core::{default_vault_path, Vault};
use tauri::State;

use crate::dto::VaultSummary;
use crate::state::{
    canonical_path, path_string, run_blocking, vault_error, ActiveVault, AppState,
    ERROR_VAULT_NOT_FOUND,
};

#[tauri::command]
pub(crate) fn get_default_vault_path() -> Result<String, String> {
    Ok(path_string(&default_vault_path()))
}

#[tauri::command]
pub(crate) fn list_vaults(state: State<'_, AppState>) -> Result<Vec<VaultSummary>, String> {
    let registry = state.lock_registry()?;
    Ok(registry
        .sorted()
        .into_iter()
        .map(VaultSummary::from)
        .collect())
}

#[tauri::command]
pub(crate) async fn create_vault(
    path: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<VaultSummary, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        let vault = Vault::create(path, &name).map_err(vault_error)?;
        let summary = state.register_vault(&vault)?;
        state.activate(vault, summary.clone())?;
        Ok(summary)
    })
    .await
}

#[tauri::command]
pub(crate) async fn open_vault(
    path: String,
    state: State<'_, AppState>,
) -> Result<VaultSummary, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        let vault = Vault::open(path).map_err(vault_error)?;
        let summary = state.register_vault(&vault)?;
        state.activate(vault, summary.clone())?;
        Ok(summary)
    })
    .await
}

#[tauri::command]
pub(crate) fn remove_vault(id: String, state: State<'_, AppState>) -> Result<(), String> {
    {
        let mut registry = state.lock_registry()?;
        if registry.remove(&id).is_none() {
            return Err(ERROR_VAULT_NOT_FOUND.to_owned());
        }
        state.save_registry(&registry)?;
    }

    let mut active = state.lock_active()?;
    if active.as_ref().is_some_and(|vault| vault.vault.id() == id) {
        *active = None;
    }
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn move_vault(
    id: String,
    new_path: String,
    state: State<'_, AppState>,
) -> Result<VaultSummary, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        let record = {
            let registry = state.lock_registry()?;
            registry
                .find(&id)
                .cloned()
                .ok_or_else(|| ERROR_VAULT_NOT_FOUND.to_owned())?
        };
        let vault = Vault::open(&record.path).map_err(vault_error)?;
        let moved = vault.move_to(new_path).map_err(vault_error)?;
        let summary = {
            let mut registry = state.lock_registry()?;
            if !registry.update_path(&id, canonical_path(moved.path())) {
                return Err(ERROR_VAULT_NOT_FOUND.to_owned());
            }
            registry.touch(&id);
            state.save_registry(&registry)?;
            registry
                .find(&id)
                .map(VaultSummary::from)
                .ok_or_else(|| ERROR_VAULT_NOT_FOUND.to_owned())?
        };
        state.activate(moved, summary.clone())?;
        Ok(summary)
    })
    .await
}

#[tauri::command]
pub(crate) fn get_active_vault(state: State<'_, AppState>) -> Result<Option<VaultSummary>, String> {
    let active = state.lock_active()?;
    Ok(active.as_ref().map(ActiveVault::summary))
}

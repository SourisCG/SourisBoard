use std::fs;

use tauri::Manager;

mod commands;
mod drive;
mod dto;
mod state;
mod watcher;

pub(crate) use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));

    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            let (registry, _) = state::load_registry_with_recovery(&config_dir);
            let state = AppState::new(config_dir, data_dir, registry);
            state.drive.hydrate();
            if let Some(summary) = state.restore_active() {
                eprintln!("restored active vault: {}", summary.path);
            }
            let watcher_state = state.clone();
            app.manage(state);
            watcher::spawn(app.handle().clone(), watcher_state);
            if let (Some(window), Some(icon)) =
                (app.get_webview_window("main"), app.default_window_icon())
            {
                let _ = window.set_icon(icon.clone());
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::vaults::get_default_vault_path,
            commands::vaults::list_vaults,
            commands::vaults::create_vault,
            commands::vaults::open_vault,
            commands::vaults::remove_vault,
            commands::vaults::move_vault,
            commands::vaults::get_active_vault,
            commands::notes::list_notes,
            commands::notes::create_note,
            commands::notes::read_note,
            commands::notes::save_note,
            commands::notes::delete_note,
            commands::notes::rename_note,
            commands::notes::create_note_folder,
            commands::notes::list_note_folders,
            commands::notes::rename_note_folder,
            commands::notes::delete_note_folder,
            commands::notes::analyze_note,
            commands::notes::list_favorites,
            commands::notes::toggle_favorite,
            commands::notes::list_notes_by_tag,
            commands::documents::list_drawings,
            commands::documents::create_drawing,
            commands::documents::read_drawing,
            commands::documents::save_drawing,
            commands::documents::delete_drawing,
            commands::documents::rename_drawing,
            commands::documents::list_drawing_folders,
            commands::documents::create_drawing_folder,
            commands::documents::rename_drawing_folder,
            commands::documents::delete_drawing_folder,
            commands::documents::list_canvases,
            commands::documents::create_canvas,
            commands::documents::read_canvas,
            commands::documents::save_canvas,
            commands::documents::delete_canvas,
            commands::documents::rename_canvas,
            commands::documents::list_canvas_folders,
            commands::documents::create_canvas_folder,
            commands::documents::rename_canvas_folder,
            commands::documents::delete_canvas_folder,
            commands::documents::parse_canvas_scene,
            commands::documents::serialize_canvas_scene,
            commands::documents::parse_drawing_scene,
            commands::documents::merge_drawing_scene_extras,
            commands::documents::parse_drawing_references,
            commands::documents::append_drawing_reference,
            commands::notes::search_notes,
            commands::notes::get_backlinks,
            commands::notes::get_tags,
            commands::assets::save_asset,
            commands::assets::read_asset,
            commands::graph::get_graph,
            commands::graph::get_graph_layout,
            commands::settings::get_app_settings,
            commands::settings::save_app_settings,
            drive::commands::drive_get_settings,
            drive::commands::drive_set_custom_client,
            drive::commands::drive_clear_custom_client,
            drive::commands::drive_connect,
            drive::commands::drive_disconnect,
            drive::commands::drive_status,
            drive::commands::drive_get_selection,
            drive::commands::drive_set_selection,
            drive::commands::drive_get_vault_sync,
            drive::commands::drive_set_vault_sync,
            drive::commands::drive_sync_now,
            drive::commands::drive_preview_sync,
            drive::commands::drive_pull_now,
            drive::commands::drive_push_now,
            drive::commands::drive_download_file,
            drive::commands::drive_list_remote_vaults,
            drive::commands::drive_default_import_path,
            drive::commands::drive_import_vault,
            drive::commands::drive_get_conflicts,
            drive::commands::drive_resolve_conflict
        ])
        .run(tauri::generate_context!())
        .expect("failed to run SourisBoard");
}

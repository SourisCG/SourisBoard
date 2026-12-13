use serde_json::{Map, Value};
use souris_core::{CanvasEdgeRecord, CanvasNodeRecord, DocumentKind};
use tauri::State;

use crate::dto::{
    CanvasEdgeDto, CanvasNodeDto, CanvasSceneDto, FileDocumentDto, FileSummaryDto,
    ParsedDrawingSceneDto, SaveDocumentResultDto,
};
use crate::state::{document_error, run_blocking, ActiveVault, AppState};

fn list_documents_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
) -> Result<Vec<FileSummaryDto>, String> {
    let documents = active
        .documents(kind)
        .list_documents()
        .map_err(document_error)?;
    Ok(documents.into_iter().map(FileSummaryDto::from).collect())
}

fn create_document_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
    folder: Option<&str>,
    title: &str,
) -> Result<FileDocumentDto, String> {
    let document = active
        .documents(kind)
        .create_document_in_folder(folder, title)
        .map_err(document_error)?;
    Ok(FileDocumentDto::from(document))
}

fn read_document_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
    path: &str,
) -> Result<FileDocumentDto, String> {
    let document = active
        .documents(kind)
        .read_document(path)
        .map_err(document_error)?;
    Ok(FileDocumentDto::from(document))
}

fn save_document_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
    path: &str,
    content: &str,
    expected_mtime: Option<i64>,
) -> Result<SaveDocumentResultDto, String> {
    let result = active
        .documents(kind)
        .save_document(path, content, expected_mtime)
        .map_err(document_error)?;
    Ok(SaveDocumentResultDto::from(result))
}

fn delete_document_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
    path: &str,
) -> Result<(), String> {
    active
        .documents(kind)
        .delete_document(path)
        .map_err(document_error)?;
    Ok(())
}

fn rename_document_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
    old_path: &str,
    new_path: &str,
) -> Result<FileDocumentDto, String> {
    let document = active
        .documents(kind)
        .rename_document(old_path, new_path)
        .map_err(document_error)?;
    Ok(FileDocumentDto::from(document))
}

#[tauri::command]
pub(crate) fn parse_canvas_scene(content: String) -> Option<CanvasSceneDto> {
    souris_core::parse_canvas_scene(&content).map(CanvasSceneDto::from)
}

#[tauri::command]
pub(crate) fn serialize_canvas_scene(
    nodes: Vec<CanvasNodeDto>,
    edges: Vec<CanvasEdgeDto>,
) -> String {
    let nodes: Vec<CanvasNodeRecord> = nodes.into_iter().map(CanvasNodeRecord::from).collect();
    let edges: Vec<CanvasEdgeRecord> = edges.into_iter().map(CanvasEdgeRecord::from).collect();
    souris_core::serialize_canvas_scene(&nodes, &edges)
}

#[tauri::command]
pub(crate) fn parse_drawing_scene(content: String) -> Option<ParsedDrawingSceneDto> {
    souris_core::parse_drawing_scene(&content).map(ParsedDrawingSceneDto::from)
}

#[tauri::command]
pub(crate) fn merge_drawing_scene_extras(serialized: String, extras: Map<String, Value>) -> String {
    souris_core::merge_drawing_scene_extras(&serialized, &extras)
}

#[tauri::command]
pub(crate) fn parse_drawing_references(markdown: String) -> Vec<String> {
    souris_core::parse_drawing_references(&markdown)
}

#[tauri::command]
pub(crate) fn append_drawing_reference(markdown: String, path: String) -> String {
    souris_core::append_drawing_reference(&markdown, &path)
}

#[tauri::command]
pub(crate) async fn list_drawings(
    state: State<'_, AppState>,
) -> Result<Vec<FileSummaryDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| list_documents_in(active, DocumentKind::Drawing))
    })
    .await
}

#[tauri::command]
pub(crate) async fn create_drawing(
    title: String,
    folder: Option<String>,
    state: State<'_, AppState>,
) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            create_document_in(active, DocumentKind::Drawing, folder.as_deref(), &title)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn list_drawing_folders(
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            active
                .documents(DocumentKind::Drawing)
                .list_folders()
                .map_err(document_error)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn create_drawing_folder(
    folder: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            active
                .documents(DocumentKind::Drawing)
                .create_folder(folder.as_deref())
                .map_err(document_error)
        })
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn rename_drawing_folder(
    old_folder: String,
    new_folder: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            active
                .documents(DocumentKind::Drawing)
                .rename_folder(&old_folder, &new_folder)
                .map(|_| ())
                .map_err(document_error)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn delete_drawing_folder(
    folder: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            active
                .documents(DocumentKind::Drawing)
                .delete_folder(&folder)
                .map_err(document_error)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn read_drawing(
    path: String,
    state: State<'_, AppState>,
) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| read_document_in(active, DocumentKind::Drawing, &path))
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn save_drawing(
    path: String,
    content: String,
    expected_mtime: Option<i64>,
    state: State<'_, AppState>,
) -> Result<SaveDocumentResultDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            save_document_in(
                active,
                DocumentKind::Drawing,
                &path,
                &content,
                expected_mtime,
            )
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn delete_drawing(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| delete_document_in(active, DocumentKind::Drawing, &path))
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn rename_drawing(
    old_path: String,
    new_path: String,
    state: State<'_, AppState>,
) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            rename_document_in(active, DocumentKind::Drawing, &old_path, &new_path)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn list_canvases(
    state: State<'_, AppState>,
) -> Result<Vec<FileSummaryDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| list_documents_in(active, DocumentKind::Canvas))
    })
    .await
}

#[tauri::command]
pub(crate) async fn create_canvas(
    title: String,
    folder: Option<String>,
    state: State<'_, AppState>,
) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            create_document_in(active, DocumentKind::Canvas, folder.as_deref(), &title)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn list_canvas_folders(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            active
                .documents(DocumentKind::Canvas)
                .list_folders()
                .map_err(document_error)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn create_canvas_folder(
    folder: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            active
                .documents(DocumentKind::Canvas)
                .create_folder(folder.as_deref())
                .map_err(document_error)
        })
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn rename_canvas_folder(
    old_folder: String,
    new_folder: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            active
                .documents(DocumentKind::Canvas)
                .rename_folder(&old_folder, &new_folder)
                .map(|_| ())
                .map_err(document_error)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn delete_canvas_folder(
    folder: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            active
                .documents(DocumentKind::Canvas)
                .delete_folder(&folder)
                .map_err(document_error)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn read_canvas(
    path: String,
    state: State<'_, AppState>,
) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| read_document_in(active, DocumentKind::Canvas, &path))
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn save_canvas(
    path: String,
    content: String,
    expected_mtime: Option<i64>,
    state: State<'_, AppState>,
) -> Result<SaveDocumentResultDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            save_document_in(
                active,
                DocumentKind::Canvas,
                &path,
                &content,
                expected_mtime,
            )
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn delete_canvas(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| delete_document_in(active, DocumentKind::Canvas, &path))
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn rename_canvas(
    old_path: String,
    new_path: String,
    state: State<'_, AppState>,
) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            rename_document_in(active, DocumentKind::Canvas, &old_path, &new_path)
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use souris_core::{Vault, VaultRecord};
    use tempfile::{tempdir, TempDir};

    use super::*;
    use crate::dto::VaultSummary;

    fn config_dir(dir: &TempDir) -> PathBuf {
        let path = dir.path().join("config");
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn create_vault(dir: &TempDir, name: &str) -> Vault {
        Vault::create(dir.path().join("vault"), name).unwrap()
    }

    fn active_vault(config: &Path, vault: Vault) -> ActiveVault {
        let record = VaultRecord::new(vault.id(), vault.name(), vault.path());
        ActiveVault::open(config, vault, VaultSummary::from(&record)).unwrap()
    }

    #[test]
    fn document_helpers_cover_create_read_save_conflict_and_delete() {
        let dir = tempdir().unwrap();
        let config = config_dir(&dir);
        let mut active = active_vault(&config, create_vault(&dir, "Documents Test"));

        let drawing =
            create_document_in(&mut active, DocumentKind::Drawing, None, "Board").unwrap();
        assert_eq!(drawing.path, "drawings/board.excalidraw");
        assert_eq!(drawing.title, "board");
        assert_eq!(
            list_documents_in(&mut active, DocumentKind::Drawing)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            read_document_in(&mut active, DocumentKind::Drawing, &drawing.path)
                .unwrap()
                .content,
            drawing.content
        );

        let saved = save_document_in(
            &mut active,
            DocumentKind::Drawing,
            &drawing.path,
            "{\"type\":\"excalidraw\",\"version\":2}",
            Some(drawing.mtime),
        )
        .unwrap();
        assert!(saved.mtime >= drawing.mtime);

        let conflict = save_document_in(
            &mut active,
            DocumentKind::Drawing,
            &drawing.path,
            "{\"changed\":true}",
            Some(saved.mtime.saturating_add(1)),
        )
        .unwrap_err();
        assert_eq!(conflict, "content_conflict");

        let invalid = save_document_in(
            &mut active,
            DocumentKind::Drawing,
            &drawing.path,
            "not json",
            None,
        )
        .unwrap_err();
        assert_eq!(invalid, "invalid_content");

        let canvas = create_document_in(&mut active, DocumentKind::Canvas, None, "Flow").unwrap();
        assert_eq!(canvas.path, "canvases/flow.canvas.json");
        assert_eq!(
            list_documents_in(&mut active, DocumentKind::Canvas)
                .unwrap()
                .len(),
            1
        );

        delete_document_in(&mut active, DocumentKind::Drawing, &drawing.path).unwrap();
        assert!(list_documents_in(&mut active, DocumentKind::Drawing)
            .unwrap()
            .is_empty());
        delete_document_in(&mut active, DocumentKind::Canvas, &canvas.path).unwrap();
        assert!(list_documents_in(&mut active, DocumentKind::Canvas)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn parse_canvas_scene_command_matches_the_frontend_contract() {
        let content = r#"{"version":2,"nodes":[{"id":"n1","type":"note","position":{"x":1,"y":2},"data":{"label":"A"}}],"edges":[]}"#;

        let scene = parse_canvas_scene(content.to_owned()).expect("valid canvas");
        let json = serde_json::to_value(&scene).unwrap();

        assert_eq!(json["version"], 2);
        assert_eq!(json["nodes"][0]["id"], "n1");
        assert_eq!(json["nodes"][0]["type"], "note");
        assert_eq!(json["nodes"][0]["position"]["x"], 1.0);
        assert_eq!(json["nodes"][0]["position"]["y"], 2.0);
        assert_eq!(json["nodes"][0]["data"]["label"], "A");
        assert_eq!(json["edges"], serde_json::json!([]));

        assert!(parse_canvas_scene("{".to_owned()).is_none());
    }

    #[test]
    fn serialize_canvas_scene_command_keeps_only_persisted_fields() {
        let content = r#"{"version":1,"nodes":[{"id":"n1","type":"drawing","position":{"x":3,"y":4},"data":{"path":"drawings/a.excalidraw"}}],"edges":[{"id":"e1","source":"n1","target":"n1"}]}"#;
        let scene = parse_canvas_scene(content.to_owned()).unwrap();
        let json = serde_json::to_value(&scene).unwrap();

        let nodes: Vec<CanvasNodeDto> = serde_json::from_value(json["nodes"].clone()).unwrap();
        let edges: Vec<CanvasEdgeDto> = serde_json::from_value(json["edges"].clone()).unwrap();
        let serialized = serialize_canvas_scene(nodes, edges);
        let reparsed = serde_json::from_str::<Value>(&serialized).unwrap();

        assert_eq!(reparsed["version"], 1);
        assert_eq!(reparsed["nodes"][0]["id"], "n1");
        assert_eq!(reparsed["nodes"][0]["type"], "drawing");
        assert_eq!(reparsed["edges"][0]["id"], "e1");
    }

    #[test]
    fn parse_drawing_scene_command_splits_initial_data_and_extras() {
        let content = r#"{"type":"excalidraw","version":2,"elements":[{"id":"r1"}],"customMeta":{"board":"alpha"}}"#;

        let scene = parse_drawing_scene(content.to_owned()).expect("valid drawing");
        let json = serde_json::to_value(&scene).unwrap();

        assert_eq!(json["initialData"]["type"], "excalidraw");
        assert_eq!(json["initialData"]["elements"][0]["id"], "r1");
        assert_eq!(json["initialData"]["files"], serde_json::json!({}));
        assert_eq!(json["extras"]["customMeta"]["board"], "alpha");

        assert!(parse_drawing_scene("not json".to_owned()).is_none());
    }

    #[test]
    fn merge_drawing_scene_extras_command_preserves_known_fields() {
        let serialized = r#"{"type":"excalidraw","version":2,"elements":[]}"#;
        let extras = serde_json::json!({
            "version": 99,
            "customMeta": { "board": "beta" }
        });
        let extras: Map<String, Value> = extras.as_object().cloned().unwrap();

        let merged = merge_drawing_scene_extras(serialized.to_owned(), extras);
        let json = serde_json::from_str::<Value>(&merged).unwrap();

        assert_eq!(json["version"], 2);
        assert_eq!(json["customMeta"]["board"], "beta");
        assert_eq!(
            merge_drawing_scene_extras("not json".to_owned(), Map::new()),
            "not json"
        );
    }

    #[test]
    fn drawing_reference_commands_match_the_markdown_contract() {
        let markdown = "# Board\n\n```excalidraw\ndrawings/sketch.excalidraw\n```\n";

        assert_eq!(
            parse_drawing_references(markdown.to_owned()),
            vec!["drawings/sketch.excalidraw".to_owned()]
        );
        assert_eq!(
            append_drawing_reference("".to_owned(), "drawings/new.excalidraw".to_owned()),
            "```excalidraw\ndrawings/new.excalidraw\n```\n"
        );
    }
}

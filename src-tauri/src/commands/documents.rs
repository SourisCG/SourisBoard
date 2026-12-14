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
#[path = "unit_tests/documents.rs"]
mod tests;

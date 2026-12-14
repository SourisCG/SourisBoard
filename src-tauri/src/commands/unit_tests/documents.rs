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

    let drawing = create_document_in(&mut active, DocumentKind::Drawing, None, "Board").unwrap();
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

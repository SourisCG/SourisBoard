use souris_core::NoteFile;

use super::*;
use crate::commands::notes::note_file_dto;

#[test]
fn dto_conversions_map_core_fields() {
    let summary = NoteSummary {
        path: "notes/a.md".to_owned(),
        title: "Alpha".to_owned(),
        hash: "hash-a".to_owned(),
        mtime: 11,
    };
    assert_eq!(
        NoteSummaryDto::from(summary),
        NoteSummaryDto {
            path: "notes/a.md".to_owned(),
            title: "Alpha".to_owned(),
            mtime: 11,
        }
    );

    let file = NoteFile {
        path: "notes/b.md".to_owned(),
        content: "---\ntitle: Front\n---\n# Heading\n".to_owned(),
        hash: "hash-b".to_owned(),
        mtime: 12,
    };
    let dto = note_file_dto(file);
    assert_eq!(dto.title, "Front");
    assert_eq!(dto.path, "notes/b.md");
    assert_eq!(dto.hash, "hash-b");
    assert_eq!(dto.mtime, 12);

    let save = SaveResult {
        path: "notes/b.md".to_owned(),
        hash: "hash-c".to_owned(),
        mtime: 13,
        created: false,
    };
    assert_eq!(
        SaveResultDto::from(save),
        SaveResultDto {
            hash: "hash-c".to_owned(),
            mtime: 13,
        }
    );

    let hit = SearchHit {
        path: "notes/b.md".to_owned(),
        title: "Front".to_owned(),
        snippet: "<mark>needle</mark>".to_owned(),
    };
    assert_eq!(
        SearchHitDto::from(hit),
        SearchHitDto {
            path: "notes/b.md".to_owned(),
            title: "Front".to_owned(),
            snippet: "<mark>needle</mark>".to_owned(),
        }
    );

    assert_eq!(
        TagCountDto::from(TagCount {
            tag: "rust".to_owned(),
            count: 2,
        }),
        TagCountDto {
            tag: "rust".to_owned(),
            count: 2,
        }
    );
}

#[test]
fn document_dto_conversions_match_the_frontend_contract() {
    let summary = FileSummary {
        path: "drawings/a.excalidraw".to_owned(),
        title: "a".to_owned(),
        hash: "hash-a".to_owned(),
        mtime: 21,
    };
    let summary_dto = FileSummaryDto::from(summary);
    assert_eq!(
        summary_dto,
        FileSummaryDto {
            path: "drawings/a.excalidraw".to_owned(),
            title: "a".to_owned(),
            mtime: 21,
        }
    );
    assert_eq!(
        serde_json::to_value(&summary_dto).unwrap(),
        serde_json::json!({
            "path": "drawings/a.excalidraw",
            "title": "a",
            "mtime": 21,
        })
    );

    let document = FileDocument {
        path: "canvases/b.canvas.json".to_owned(),
        title: "b".to_owned(),
        content: "{\"nodes\":[],\"edges\":[]}".to_owned(),
        hash: "hash-b".to_owned(),
        mtime: 22,
    };
    let document_dto = FileDocumentDto::from(document);
    assert_eq!(
        document_dto,
        FileDocumentDto {
            path: "canvases/b.canvas.json".to_owned(),
            title: "b".to_owned(),
            content: "{\"nodes\":[],\"edges\":[]}".to_owned(),
            mtime: 22,
        }
    );
    assert_eq!(
        serde_json::to_value(&document_dto).unwrap(),
        serde_json::json!({
            "path": "canvases/b.canvas.json",
            "title": "b",
            "content": "{\"nodes\":[],\"edges\":[]}",
            "mtime": 22,
        })
    );

    let save = SaveDocumentResult {
        path: "canvases/b.canvas.json".to_owned(),
        hash: "hash-c".to_owned(),
        mtime: 23,
        created: false,
    };
    let save_dto = SaveDocumentResultDto::from(save);
    assert_eq!(save_dto, SaveDocumentResultDto { mtime: 23 });
    assert_eq!(
        serde_json::to_value(&save_dto).unwrap(),
        serde_json::json!({ "mtime": 23 })
    );
}

#[test]
fn canvas_scene_dto_uses_the_camel_case_contract() {
    let scene = souris_core::parse_canvas_scene(
        r#"{"version":3,"nodes":[{"id":"n1","type":"note","position":{"x":1,"y":2},"data":{"label":"A"}}],"edges":[]}"#,
    )
    .unwrap();

    let dto = CanvasSceneDto::from(scene);
    assert_eq!(
        serde_json::to_value(&dto).unwrap(),
        serde_json::json!({
            "version": 3,
            "nodes": [{
                "id": "n1",
                "type": "note",
                "position": { "x": 1.0, "y": 2.0 },
                "data": { "label": "A" },
            }],
            "edges": [],
        })
    );
}

#[test]
fn settings_dto_uses_base_url_and_identity() {
    let settings = AppSettings {
        collab_identity: CollabIdentity {
            id: "user-1".to_owned(),
            name: "Ada".to_owned(),
            color: "#00b5ff".to_owned(),
        },
        collab_base_url: Some("https://collab.example.com".to_owned()),
    };

    let dto = AppSettingsDto::from(&settings);
    assert_eq!(
        serde_json::to_value(&dto).unwrap(),
        serde_json::json!({
            "baseUrl": "https://collab.example.com",
            "identity": {
                "id": "user-1",
                "name": "Ada",
                "color": "#00b5ff",
            },
        })
    );
}

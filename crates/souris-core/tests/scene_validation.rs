//! TDD Red tests for the Rust port of `src/lib/canvasScene.ts` and
//! `src/lib/drawingScene.ts`.
//!
//! Expected public API:
//!
//! ```ignore
//! pub const CANVAS_VERSION: i64 = 1;
//! pub type CanvasNodeData = serde_json::Map<String, serde_json::Value>;
//! pub struct CanvasPosition { pub x: f64, pub y: f64 }
//! pub enum CanvasNodeKind { Note, Drawing, Text }
//! pub struct CanvasNodeRecord {
//!     pub id: String,
//!     pub kind: CanvasNodeKind,
//!     pub position: CanvasPosition,
//!     pub data: CanvasNodeData,
//! }
//! pub struct CanvasEdgeRecord { pub id: String, pub source: String, pub target: String }
//! pub struct CanvasScene { pub version: i64, pub nodes: Vec<CanvasNodeRecord>, pub edges: Vec<CanvasEdgeRecord> }
//!
//! pub fn parse_canvas_scene(content: &str) -> Option<CanvasScene>;
//! pub fn serialize_canvas_scene(
//!     nodes: &[CanvasNodeRecord],
//!     edges: &[CanvasEdgeRecord],
//! ) -> String;
//!
//! pub struct ParsedDrawingScene {
//!     pub initial_data: serde_json::Map<String, serde_json::Value>,
//!     pub extras: serde_json::Map<String, serde_json::Value>,
//! }
//! pub fn parse_drawing_scene(content: &str) -> Option<ParsedDrawingScene>;
//! pub fn merge_drawing_scene_extras(
//!     serialized: &str,
//!     extras: &serde_json::Map<String, serde_json::Value>,
//! ) -> String;
//! ```

use proptest::prelude::*;
use serde_json::{json, Map, Value};
use souris_core::documents::{
    merge_drawing_scene_extras, parse_canvas_scene, parse_drawing_scene, serialize_canvas_scene,
    CanvasEdgeRecord, CanvasNodeKind, CanvasNodeRecord, CanvasPosition, CanvasScene,
};

fn data(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap_or_default()
}

fn sample_nodes() -> Vec<CanvasNodeRecord> {
    vec![
        CanvasNodeRecord {
            id: "note_1".to_owned(),
            kind: CanvasNodeKind::Note,
            position: CanvasPosition { x: 12.0, y: 34.0 },
            data: data(json!({
                "label": "Alpha",
                "title": "Alpha",
                "path": "notes/alpha.md"
            })),
        },
        CanvasNodeRecord {
            id: "drawing_1".to_owned(),
            kind: CanvasNodeKind::Drawing,
            position: CanvasPosition { x: 100.0, y: 200.0 },
            data: data(json!({
                "label": "Sketch",
                "title": "Sketch",
                "path": "drawings/sketch.excalidraw",
                "color": "red"
            })),
        },
        CanvasNodeRecord {
            id: "text_1".to_owned(),
            kind: CanvasNodeKind::Text,
            position: CanvasPosition { x: -40.5, y: 0.25 },
            data: data(json!({ "label": "Caption" })),
        },
    ]
}

fn sample_edges() -> Vec<CanvasEdgeRecord> {
    vec![
        CanvasEdgeRecord {
            id: "edge_1".to_owned(),
            source: "note_1".to_owned(),
            target: "drawing_1".to_owned(),
        },
        CanvasEdgeRecord {
            id: "edge_2".to_owned(),
            source: "drawing_1".to_owned(),
            target: "text_1".to_owned(),
        },
    ]
}

fn empty_canvas() -> CanvasScene {
    CanvasScene {
        version: 1,
        nodes: Vec::new(),
        edges: Vec::new(),
    }
}

fn canvas_json(nodes: Value, edges: Value) -> String {
    json!({ "nodes": nodes, "edges": edges }).to_string()
}

#[test]
fn blank_canvas_content_returns_an_empty_scene() {
    for content in ["", "   ", "\r\n\t"] {
        assert_eq!(
            parse_canvas_scene(content),
            Some(empty_canvas()),
            "content: {content:?}"
        );
    }
}

#[test]
fn canvas_preserves_version_nodes_edges_positions_and_data() {
    let input = json!({
        "version": 7,
        "nodes": [
            {
                "id": "note_1",
                "type": "note",
                "position": { "x": 12, "y": 34 },
                "data": { "label": "Alpha", "title": "Alpha", "path": "notes/alpha.md" }
            },
            {
                "id": "drawing_1",
                "type": "drawing",
                "position": { "x": 100, "y": 200 },
                "data": {
                    "label": "Sketch",
                    "title": "Sketch",
                    "path": "drawings/sketch.excalidraw",
                    "color": "red"
                }
            },
            {
                "id": "text_1",
                "type": "text",
                "position": { "x": -40.5, "y": 0.25 },
                "data": { "label": "Caption" }
            }
        ],
        "edges": [
            { "id": "edge_1", "source": "note_1", "target": "drawing_1" },
            { "id": "edge_2", "source": "drawing_1", "target": "text_1" }
        ],
        "ignoredRoot": "value"
    })
    .to_string();

    let parsed = parse_canvas_scene(&input).expect("valid canvas");

    assert_eq!(
        parsed,
        CanvasScene {
            version: 7,
            nodes: sample_nodes(),
            edges: sample_edges(),
        }
    );
    assert_eq!(parsed.nodes[1].data["color"], json!("red"));
}

#[test]
fn canvas_defaults_the_version_when_missing_or_invalid() {
    let missing = parse_canvas_scene(r#"{"nodes":[],"edges":[]}"#).unwrap();
    assert_eq!(missing.version, 1);

    let string_version = parse_canvas_scene(r#"{"version":"2","nodes":[],"edges":[]}"#).unwrap();
    assert_eq!(string_version.version, 1);

    let null_version = parse_canvas_scene(r#"{"version":null,"nodes":[],"edges":[]}"#).unwrap();
    assert_eq!(null_version.version, 1);
}

#[test]
fn canvas_accepts_null_collections_as_empty_collections() {
    let parsed = parse_canvas_scene(r#"{"nodes":null,"edges":null}"#).unwrap();

    assert_eq!(parsed, empty_canvas());
}

#[test]
fn canvas_returns_none_for_invalid_documents() {
    let cases = [
        ("invalid JSON", "{"),
        ("a JSON array", "[]"),
        ("a JSON string", "\"canvas\""),
        ("JSON null", "null"),
        ("nodes not an array", r#"{"nodes":{}}"#),
        ("edges not an array", r#"{"edges":"nope"}"#),
    ];

    for (label, content) in cases {
        assert_eq!(parse_canvas_scene(content), None, "case: {label}");
    }
}

#[test]
fn canvas_filters_malformed_nodes_and_keeps_valid_ones() {
    let input = canvas_json(
        json!([
            {
                "id": "note_1",
                "type": "note",
                "position": { "x": 12, "y": 34 },
                "data": { "label": "Alpha" }
            },
            { "id": "", "type": "note", "position": { "x": 0, "y": 0 } },
            { "id": "bad-type", "type": "image", "position": { "x": 0, "y": 0 } },
            { "id": "bad-x", "type": "note", "position": { "x": "0", "y": 0 } },
            { "id": "bad-y", "type": "note", "position": { "x": 0, "y": null } },
            { "id": "missing-position", "type": "note" },
            { "id": "not-an-object" },
            { "id": "note_1", "type": "note", "position": { "x": 1, "y": 2 } }
        ]),
        json!([]),
    );

    let parsed = parse_canvas_scene(&input).expect("valid canvas");

    assert_eq!(parsed.nodes.len(), 1);
    assert_eq!(parsed.nodes[0].id, "note_1");
    assert_eq!(
        parsed.nodes[0].position,
        CanvasPosition { x: 12.0, y: 34.0 }
    );
}

#[test]
fn canvas_accepts_note_drawing_and_text_node_kinds() {
    let input = canvas_json(
        json!([
            { "id": "n", "type": "note", "position": { "x": 0, "y": 0 } },
            { "id": "d", "type": "drawing", "position": { "x": 1, "y": 1 } },
            { "id": "t", "type": "text", "position": { "x": 2, "y": 2 } }
        ]),
        json!([]),
    );

    let parsed = parse_canvas_scene(&input).expect("valid canvas");

    assert_eq!(
        parsed
            .nodes
            .iter()
            .map(|node| node.kind.clone())
            .collect::<Vec<_>>(),
        vec![
            CanvasNodeKind::Note,
            CanvasNodeKind::Drawing,
            CanvasNodeKind::Text
        ]
    );
}

#[test]
fn canvas_sanitizes_node_data_without_discarding_unknown_keys() {
    let input = canvas_json(
        json!([
            {
                "id": "n1",
                "type": "note",
                "position": { "x": 0, "y": 0 },
                "data": { "label": 5, "title": null, "path": ["x"], "extra": true }
            },
            {
                "id": "n2",
                "type": "note",
                "position": { "x": 1, "y": 1 },
                "data": "not-an-object"
            }
        ]),
        json!([]),
    );

    let parsed = parse_canvas_scene(&input).expect("valid canvas");

    assert_eq!(parsed.nodes[0].data, data(json!({ "extra": true })));
    assert_eq!(parsed.nodes[1].data, data(json!({})));
}

#[test]
fn canvas_deduplicates_node_ids_keeping_the_first_record() {
    let input = canvas_json(
        json!([
            {
                "id": "same",
                "type": "note",
                "position": { "x": 1, "y": 2 },
                "data": { "label": "first" }
            },
            {
                "id": "same",
                "type": "drawing",
                "position": { "x": 9, "y": 9 },
                "data": { "label": "second" }
            }
        ]),
        json!([]),
    );

    let parsed = parse_canvas_scene(&input).expect("valid canvas");

    assert_eq!(parsed.nodes.len(), 1);
    assert_eq!(parsed.nodes[0].kind, CanvasNodeKind::Note);
    assert_eq!(parsed.nodes[0].position, CanvasPosition { x: 1.0, y: 2.0 });
}

#[test]
fn canvas_drops_dangling_edges_and_deduplicates_edge_ids() {
    let input = canvas_json(
        json!([
            { "id": "note_1", "type": "note", "position": { "x": 0, "y": 0 } },
            { "id": "drawing_1", "type": "drawing", "position": { "x": 1, "y": 1 } }
        ]),
        json!([
            { "id": "edge_1", "source": "note_1", "target": "drawing_1" },
            { "id": "edge_1", "source": "drawing_1", "target": "note_1" },
            { "id": "missing-source", "source": "ghost", "target": "note_1" },
            { "id": "missing-target", "source": "note_1", "target": "ghost" },
            { "id": "", "source": "note_1", "target": "drawing_1" },
            { "id": "bad-source", "source": 1, "target": "drawing_1" },
            { "id": "not-an-object" }
        ]),
    );

    let parsed = parse_canvas_scene(&input).expect("valid canvas");

    assert_eq!(
        parsed.edges,
        vec![CanvasEdgeRecord {
            id: "edge_1".to_owned(),
            source: "note_1".to_owned(),
            target: "drawing_1".to_owned(),
        }]
    );
}

#[test]
fn canvas_ignores_edges_when_no_nodes_are_present() {
    let input = canvas_json(
        json!([]),
        json!([{ "id": "edge_1", "source": "a", "target": "b" }]),
    );

    let parsed = parse_canvas_scene(&input).expect("valid canvas");

    assert!(parsed.edges.is_empty());
}

#[test]
fn canvas_serialization_uses_the_persisted_schema_only() {
    let serialized = serialize_canvas_scene(&sample_nodes(), &sample_edges());
    let value: Value = serde_json::from_str(&serialized).expect("valid serialized JSON");

    assert_eq!(value["version"], json!(1));
    assert_eq!(
        value["nodes"][0],
        json!({
            "id": "note_1",
            "type": "note",
            "position": { "x": 12.0, "y": 34.0 },
            "data": { "label": "Alpha", "title": "Alpha", "path": "notes/alpha.md" }
        })
    );
    assert_eq!(value["nodes"][2]["type"], json!("text"));
    assert_eq!(
        value["edges"][0],
        json!({
            "id": "edge_1",
            "source": "note_1",
            "target": "drawing_1"
        })
    );
    assert!(value.get("ignoredRoot").is_none());
}

#[test]
fn canvas_serialization_round_trips_through_parsing() {
    let nodes = sample_nodes();
    let edges = sample_edges();

    let serialized = serialize_canvas_scene(&nodes, &edges);
    let parsed = parse_canvas_scene(&serialized).expect("round-trip canvas");

    assert_eq!(
        parsed,
        CanvasScene {
            version: 1,
            nodes,
            edges,
        }
    );
}

fn sample_drawing() -> Value {
    json!({
        "type": "excalidraw",
        "version": 2,
        "source": "sourisboard",
        "elements": [
            { "id": "rect-1", "type": "rectangle", "x": 10, "y": 20 },
            { "id": "text-1", "type": "text", "x": 40, "y": 60 }
        ],
        "appState": {
            "viewBackgroundColor": "#ffffff",
            "gridSize": 20
        },
        "files": {
            "file-1": { "mimeType": "image/png", "id": "file-1", "dataURL": "data:image/png" }
        },
        "customMeta": { "board": "alpha", "revision": 3 }
    })
}

#[test]
fn blank_drawing_content_returns_the_default_scene() {
    for content in ["", "   ", "\n\t "] {
        let parsed = parse_drawing_scene(content).expect("blank content is valid");

        assert_eq!(parsed.initial_data["elements"], json!([]));
        assert_eq!(parsed.initial_data["files"], json!({}));
        assert!(!parsed.initial_data.contains_key("appState"));
        assert!(parsed.extras.is_empty());
    }
}

#[test]
fn drawing_preserves_scene_fields_and_unknown_root_metadata() {
    let scene = sample_drawing();

    let parsed = parse_drawing_scene(&scene.to_string()).expect("valid drawing");

    assert_eq!(parsed.initial_data["type"], scene["type"]);
    assert_eq!(parsed.initial_data["version"], scene["version"]);
    assert_eq!(parsed.initial_data["source"], scene["source"]);
    assert_eq!(parsed.initial_data["elements"], scene["elements"]);
    assert_eq!(parsed.initial_data["appState"], scene["appState"]);
    assert_eq!(parsed.initial_data["files"], scene["files"]);
    assert_eq!(parsed.extras["customMeta"], scene["customMeta"]);
    assert!(!parsed.extras.contains_key("elements"));
    assert!(!parsed.extras.contains_key("appState"));
    assert!(!parsed.extras.contains_key("files"));
    assert!(!parsed.extras.contains_key("type"));
    assert!(!parsed.extras.contains_key("version"));
    assert!(!parsed.extras.contains_key("source"));
}

#[test]
fn drawing_defaults_missing_collections_without_discarding_the_rest() {
    let parsed = parse_drawing_scene(r#"{"type":"excalidraw","version":2,"source":"test"}"#)
        .expect("valid drawing");

    assert_eq!(parsed.initial_data["type"], json!("excalidraw"));
    assert_eq!(parsed.initial_data["version"], json!(2));
    assert_eq!(parsed.initial_data["source"], json!("test"));
    assert_eq!(parsed.initial_data["elements"], json!([]));
    assert_eq!(parsed.initial_data["files"], json!({}));
    assert!(!parsed.initial_data.contains_key("appState"));
    assert!(parsed.extras.is_empty());
}

#[test]
fn drawing_treats_explicit_null_collections_as_empty() {
    let parsed = parse_drawing_scene(r#"{"elements":null,"appState":null,"files":null}"#)
        .expect("valid drawing");

    assert_eq!(parsed.initial_data["elements"], json!([]));
    assert_eq!(parsed.initial_data["appState"], Value::Null);
    assert_eq!(parsed.initial_data["files"], json!({}));
}

#[test]
fn drawing_returns_none_for_invalid_documents() {
    let cases = [
        ("invalid JSON", "{not json"),
        ("a JSON array", "[]"),
        ("a JSON primitive", "\"scene\""),
        ("a JSON number", "12"),
        ("JSON null", "null"),
        ("elements not an array", r#"{"elements":{}}"#),
        ("appState not an object", r#"{"appState":[]}"#),
        ("files not an object", r#"{"files":[]}"#),
    ];

    for (label, content) in cases {
        assert!(parse_drawing_scene(content).is_none(), "case: {label}");
    }
}

#[test]
fn merge_returns_the_original_string_when_there_are_no_extras() {
    let serialized = sample_drawing().to_string();

    assert_eq!(
        merge_drawing_scene_extras(&serialized, &Map::new()),
        serialized
    );
}

#[test]
fn merge_adds_extra_root_metadata_without_losing_scene_fields() {
    let scene = sample_drawing();
    let mut without_custom = scene.as_object().cloned().unwrap();
    without_custom.remove("customMeta");
    let serialized = Value::Object(without_custom).to_string();
    let extras = data(json!({
        "customMeta": { "board": "beta", "revision": 4 },
        "another": ["value"]
    }));

    let merged = merge_drawing_scene_extras(&serialized, &extras);
    let parsed: Value = serde_json::from_str(&merged).expect("valid merged JSON");

    assert_eq!(parsed["elements"], scene["elements"]);
    assert_eq!(parsed["appState"], scene["appState"]);
    assert_eq!(parsed["files"], scene["files"]);
    assert_eq!(
        parsed["customMeta"],
        json!({ "board": "beta", "revision": 4 })
    );
    assert_eq!(parsed["another"], json!(["value"]));
}

#[test]
fn merge_does_not_let_extras_overwrite_known_scene_fields() {
    let scene = sample_drawing();
    let serialized = scene.to_string();
    let extras = data(json!({
        "version": 99,
        "source": "overwritten",
        "elements": [],
        "custom": true
    }));

    let merged = merge_drawing_scene_extras(&serialized, &extras);
    let parsed: Value = serde_json::from_str(&merged).expect("valid merged JSON");

    assert_eq!(parsed["version"], json!(2));
    assert_eq!(parsed["source"], json!("sourisboard"));
    assert_eq!(parsed["elements"], scene["elements"]);
    assert_eq!(parsed["custom"], json!(true));
}

#[test]
fn merge_keeps_unknown_metadata_when_merged_back_into_parsed_output() {
    let scene = sample_drawing();
    let parsed = parse_drawing_scene(&scene.to_string()).expect("valid drawing");
    let serialized = serde_json::to_string(&parsed.initial_data).unwrap();

    let merged = merge_drawing_scene_extras(&serialized, &parsed.extras);
    let round_tripped = parse_drawing_scene(&merged).expect("round-tripped drawing");

    assert_eq!(round_tripped.initial_data["elements"], scene["elements"]);
    assert_eq!(round_tripped.extras, parsed.extras);
    assert_eq!(round_tripped.extras["customMeta"], scene["customMeta"]);
}

#[test]
fn merge_leaves_unparseable_content_untouched() {
    let extras = data(json!({ "custom": true }));

    assert_eq!(merge_drawing_scene_extras("not json", &extras), "not json");
}

proptest! {
    #[test]
    fn canvas_serialization_round_trips_generated_graphs(
        specs in proptest::collection::vec(
            (-1_000.0f64..1_000.0, -1_000.0f64..1_000.0),
            0..12,
        ),
        pairs in proptest::collection::vec((0usize..12, 0usize..12), 0..20),
    ) {
        let nodes: Vec<_> = specs
            .iter()
            .enumerate()
            .map(|(index, (x, y))| CanvasNodeRecord {
                id: format!("n{index}"),
                kind: CanvasNodeKind::Note,
                position: CanvasPosition { x: *x, y: *y },
                data: Map::new(),
            })
            .collect();
        let edges: Vec<_> = pairs
            .iter()
            .enumerate()
            .filter_map(|(index, (source, target))| {
                (source < &nodes.len() && target < &nodes.len()).then(|| CanvasEdgeRecord {
                    id: format!("e{index}"),
                    source: format!("n{source}"),
                    target: format!("n{target}"),
                })
            })
            .collect();

        let serialized = serialize_canvas_scene(&nodes, &edges);
        let parsed = parse_canvas_scene(&serialized).expect("serialized canvas parses");

        prop_assert_eq!(parsed, CanvasScene {
            version: 1,
            nodes,
            edges,
        });
    }
}

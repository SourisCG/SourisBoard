use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::service::CANVAS_DEFAULT_CONTENT;

/// Current SourisBoard canvas schema version.
pub const CANVAS_VERSION: i64 = 1;

/// Free-form per-node metadata, preserved across round trips.
pub type CanvasNodeData = Map<String, Value>;

/// Position of a canvas node.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CanvasPosition {
    /// Horizontal coordinate.
    pub x: f64,
    /// Vertical coordinate.
    pub y: f64,
}

/// Supported canvas node kinds.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CanvasNodeKind {
    /// A note reference.
    Note,
    /// An Excalidraw drawing reference.
    Drawing,
    /// A free-standing text caption.
    Text,
}

impl CanvasNodeKind {
    /// Stable lowercase representation used by the persisted schema.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Note => "note",
            Self::Drawing => "drawing",
            Self::Text => "text",
        }
    }
}

/// A canvas node as persisted on disk.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CanvasNodeRecord {
    /// Stable node id.
    pub id: String,
    /// Node kind, serialized as `type`.
    #[serde(rename = "type")]
    pub kind: CanvasNodeKind,
    /// Node position.
    pub position: CanvasPosition,
    /// Free-form metadata.
    #[serde(default)]
    pub data: CanvasNodeData,
}

/// A directed canvas edge as persisted on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CanvasEdgeRecord {
    /// Stable edge id.
    pub id: String,
    /// Source node id.
    pub source: String,
    /// Target node id.
    pub target: String,
}

/// A complete SourisBoard canvas scene.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CanvasScene {
    /// Schema version.
    pub version: i64,
    /// Nodes in document order.
    pub nodes: Vec<CanvasNodeRecord>,
    /// Edges in document order.
    pub edges: Vec<CanvasEdgeRecord>,
}

fn empty_canvas_scene() -> CanvasScene {
    CanvasScene {
        version: CANVAS_VERSION,
        nodes: Vec::new(),
        edges: Vec::new(),
    }
}

/// Parses a canvas document, filtering malformed records.
///
/// Blank content produces an empty scene. Invalid JSON, non-object documents,
/// and non-array `nodes`/`edges` values return `None`.
pub fn parse_canvas_scene(content: &str) -> Option<CanvasScene> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Some(empty_canvas_scene());
    }

    let raw: Value = serde_json::from_str(trimmed).ok()?;
    let object = raw.as_object()?;

    let node_values = match object.get("nodes") {
        None | Some(Value::Null) => None,
        Some(Value::Array(values)) => Some(values.as_slice()),
        Some(_) => return None,
    };
    let edge_values = match object.get("edges") {
        None | Some(Value::Null) => None,
        Some(Value::Array(values)) => Some(values.as_slice()),
        Some(_) => return None,
    };

    let mut nodes = Vec::new();
    let mut node_ids = std::collections::HashSet::new();
    if let Some(values) = node_values {
        for value in values {
            let Some(node) = parse_canvas_node(value) else {
                continue;
            };
            if node_ids.insert(node.id.clone()) {
                nodes.push(node);
            }
        }
    }

    let mut edges = Vec::new();
    let mut edge_ids = std::collections::HashSet::new();
    if let Some(values) = edge_values {
        for value in values {
            let Some(edge) = parse_canvas_edge(value) else {
                continue;
            };
            if !node_ids.contains(&edge.source) || !node_ids.contains(&edge.target) {
                continue;
            }
            if edge_ids.insert(edge.id.clone()) {
                edges.push(edge);
            }
        }
    }

    let version = object
        .get("version")
        .and_then(Value::as_i64)
        .unwrap_or(CANVAS_VERSION);

    Some(CanvasScene {
        version,
        nodes,
        edges,
    })
}

fn parse_canvas_node(value: &Value) -> Option<CanvasNodeRecord> {
    let object = value.as_object()?;

    let id = object.get("id")?.as_str()?.to_owned();
    if id.is_empty() {
        return None;
    }

    let kind = match object.get("type")?.as_str()? {
        "note" => CanvasNodeKind::Note,
        "drawing" => CanvasNodeKind::Drawing,
        "text" => CanvasNodeKind::Text,
        _ => return None,
    };

    let position = object.get("position")?.as_object()?;
    let x = position.get("x")?.as_f64()?;
    let y = position.get("y")?.as_f64()?;
    if !x.is_finite() || !y.is_finite() {
        return None;
    }

    let data = match object.get("data") {
        Some(Value::Object(map)) => sanitize_canvas_node_data(map),
        _ => Map::new(),
    };

    Some(CanvasNodeRecord {
        id,
        kind,
        position: CanvasPosition { x, y },
        data,
    })
}

fn sanitize_canvas_node_data(map: &Map<String, Value>) -> CanvasNodeData {
    let mut data = map.clone();
    for key in ["label", "title", "path"] {
        if data.get(key).is_some_and(|value| !value.is_string()) {
            data.remove(key);
        }
    }
    data
}

fn parse_canvas_edge(value: &Value) -> Option<CanvasEdgeRecord> {
    let object = value.as_object()?;

    let id = object.get("id")?.as_str()?.to_owned();
    if id.is_empty() {
        return None;
    }
    let source = object.get("source")?.as_str()?.to_owned();
    let target = object.get("target")?.as_str()?.to_owned();

    Some(CanvasEdgeRecord { id, source, target })
}

/// Serializes a canvas scene using only the persisted schema fields.
pub fn serialize_canvas_scene(nodes: &[CanvasNodeRecord], edges: &[CanvasEdgeRecord]) -> String {
    let scene = CanvasScene {
        version: CANVAS_VERSION,
        nodes: nodes.to_vec(),
        edges: edges.to_vec(),
    };
    serde_json::to_string(&scene).unwrap_or_else(|_| CANVAS_DEFAULT_CONTENT.to_owned())
}

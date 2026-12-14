use serde_json::{Map, Value};

const KNOWN_DRAWING_ROOT_KEYS: [&str; 6] =
    ["type", "version", "source", "elements", "appState", "files"];

/// An Excalidraw scene split into initial data and unknown root metadata.
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedDrawingScene {
    /// Root scene data passed to Excalidraw.
    pub initial_data: Map<String, Value>,
    /// Unknown root keys that must be preserved when saving.
    pub extras: Map<String, Value>,
}

/// Parses an Excalidraw drawing scene.
///
/// Blank content produces an empty scene. Invalid JSON, non-object documents,
/// and collections with the wrong JSON type return `None`.
pub fn parse_drawing_scene(content: &str) -> Option<ParsedDrawingScene> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        let mut initial_data = Map::new();
        initial_data.insert("elements".to_owned(), Value::Array(Vec::new()));
        initial_data.insert("files".to_owned(), Value::Object(Map::new()));
        return Some(ParsedDrawingScene {
            initial_data,
            extras: Map::new(),
        });
    }

    let raw: Value = serde_json::from_str(trimmed).ok()?;
    let object = raw.as_object()?;

    if let Some(value) = object.get("elements") {
        if !value.is_null() && !value.is_array() {
            return None;
        }
    }
    if let Some(value) = object.get("appState") {
        if !value.is_null() && !value.is_object() {
            return None;
        }
    }
    if let Some(value) = object.get("files") {
        if !value.is_null() && !value.is_object() {
            return None;
        }
    }

    let mut initial_data = object.clone();
    let elements = match object.get("elements") {
        Some(Value::Array(values)) => Value::Array(values.clone()),
        _ => Value::Array(Vec::new()),
    };
    initial_data.insert("elements".to_owned(), elements);
    let files = match object.get("files") {
        Some(Value::Object(map)) => Value::Object(map.clone()),
        _ => Value::Object(Map::new()),
    };
    initial_data.insert("files".to_owned(), files);

    let mut extras = Map::new();
    for (key, value) in object {
        if !KNOWN_DRAWING_ROOT_KEYS.contains(&key.as_str()) {
            extras.insert(key.clone(), value.clone());
        }
    }

    Some(ParsedDrawingScene {
        initial_data,
        extras,
    })
}

/// Merges preserved root metadata back into a serialized drawing scene.
///
/// Extras never overwrite known scene fields. When there are no extras, or the
/// serialized payload is not a JSON object, the original string is returned
/// unchanged.
pub fn merge_drawing_scene_extras(serialized: &str, extras: &Map<String, Value>) -> String {
    if extras.is_empty() {
        return serialized.to_owned();
    }

    let Ok(Value::Object(parsed)) = serde_json::from_str::<Value>(serialized) else {
        return serialized.to_owned();
    };

    let mut merged = extras.clone();
    for (key, value) in parsed {
        merged.insert(key, value);
    }

    serde_json::to_string(&Value::Object(merged)).unwrap_or_else(|_| serialized.to_owned())
}

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use souris_core::{
    format_rfc3339_millis, AppSettings, CanvasEdgeRecord, CanvasNodeKind, CanvasNodeRecord,
    CanvasPosition, CanvasScene, CollabIdentity, FileDocument, FileSummary, Graph,
    GraphLayoutOptions, GraphNode, NoteAnalysis, NoteSummary, ParsedDrawingScene,
    SaveDocumentResult, SaveResult, SearchHit, TagCount, VaultRecord,
};

use crate::state::path_string;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VaultSummary {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) path: String,
    pub(crate) last_opened_at: String,
}

impl From<&VaultRecord> for VaultSummary {
    fn from(record: &VaultRecord) -> Self {
        Self {
            id: record.id.clone(),
            name: record.name.clone(),
            path: path_string(&record.path),
            last_opened_at: format_rfc3339_millis(&record.last_opened_at),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NoteSummaryDto {
    path: String,
    title: String,
    mtime: i64,
}

impl From<NoteSummary> for NoteSummaryDto {
    fn from(summary: NoteSummary) -> Self {
        Self {
            path: summary.path,
            title: summary.title,
            mtime: summary.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NoteOutlineItemDto {
    pub(crate) level: u8,
    pub(crate) text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NoteAnalysisDto {
    pub(crate) outline: Vec<NoteOutlineItemDto>,
    pub(crate) word_count: usize,
    pub(crate) drawing_references: Vec<String>,
}

impl From<NoteAnalysis> for NoteAnalysisDto {
    fn from(analysis: NoteAnalysis) -> Self {
        Self {
            outline: analysis
                .outline
                .into_iter()
                .map(|item| NoteOutlineItemDto {
                    level: item.level,
                    text: item.text,
                })
                .collect(),
            word_count: analysis.word_count,
            drawing_references: analysis.drawing_references,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NoteFileDto {
    pub(crate) path: String,
    pub(crate) title: String,
    pub(crate) content: String,
    pub(crate) hash: String,
    pub(crate) mtime: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveResultDto {
    pub(crate) hash: String,
    pub(crate) mtime: i64,
}

impl From<SaveResult> for SaveResultDto {
    fn from(result: SaveResult) -> Self {
        Self {
            hash: result.hash,
            mtime: result.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileSummaryDto {
    path: String,
    title: String,
    mtime: i64,
}

impl From<FileSummary> for FileSummaryDto {
    fn from(summary: FileSummary) -> Self {
        Self {
            path: summary.path,
            title: summary.title,
            mtime: summary.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileDocumentDto {
    pub(crate) path: String,
    pub(crate) title: String,
    pub(crate) content: String,
    pub(crate) mtime: i64,
}

impl From<FileDocument> for FileDocumentDto {
    fn from(document: FileDocument) -> Self {
        Self {
            path: document.path,
            title: document.title,
            content: document.content,
            mtime: document.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveDocumentResultDto {
    pub(crate) mtime: i64,
}

impl From<SaveDocumentResult> for SaveDocumentResultDto {
    fn from(result: SaveDocumentResult) -> Self {
        Self {
            mtime: result.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SearchHitDto {
    path: String,
    title: String,
    snippet: String,
}

impl From<SearchHit> for SearchHitDto {
    fn from(hit: SearchHit) -> Self {
        Self {
            path: hit.path,
            title: hit.title,
            snippet: hit.snippet,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BacklinkDto {
    pub(crate) path: String,
    pub(crate) title: String,
    pub(crate) snippet: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TagCountDto {
    tag: String,
    count: usize,
}

impl From<TagCount> for TagCountDto {
    fn from(tag: TagCount) -> Self {
        Self {
            tag: tag.tag,
            count: tag.count,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GraphNodeDto {
    id: String,
    path: String,
    title: String,
}

impl From<GraphNode> for GraphNodeDto {
    fn from(node: GraphNode) -> Self {
        Self {
            id: node.path.clone(),
            path: node.path,
            title: node.title,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GraphEdgeDto {
    source: String,
    target: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GraphDto {
    nodes: Vec<GraphNodeDto>,
    edges: Vec<GraphEdgeDto>,
}

impl From<Graph> for GraphDto {
    fn from(graph: Graph) -> Self {
        Self {
            nodes: graph.nodes.into_iter().map(GraphNodeDto::from).collect(),
            edges: graph
                .edges
                .into_iter()
                .filter_map(|edge| {
                    edge.target.map(|target| GraphEdgeDto {
                        source: edge.source,
                        target,
                    })
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct GraphLayoutPointDto {
    pub(crate) id: String,
    pub(crate) x: f64,
    pub(crate) y: f64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GraphLayoutOptionsDto {
    pub(crate) width: Option<f64>,
    pub(crate) height: Option<f64>,
    pub(crate) padding: Option<f64>,
    pub(crate) iterations: Option<usize>,
}

impl GraphLayoutOptionsDto {
    pub(crate) fn into_options(self) -> GraphLayoutOptions {
        let defaults = GraphLayoutOptions::default();
        GraphLayoutOptions {
            width: self.width.unwrap_or(defaults.width),
            height: self.height.unwrap_or(defaults.height),
            padding: self.padding.unwrap_or(defaults.padding),
            iterations: self.iterations.or(defaults.iterations),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct CanvasPositionDto {
    x: f64,
    y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct CanvasNodeDto {
    id: String,
    #[serde(rename = "type")]
    kind: CanvasNodeKind,
    position: CanvasPositionDto,
    #[serde(default)]
    data: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct CanvasEdgeDto {
    id: String,
    source: String,
    target: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct CanvasSceneDto {
    version: i64,
    nodes: Vec<CanvasNodeDto>,
    edges: Vec<CanvasEdgeDto>,
}

impl From<CanvasNodeRecord> for CanvasNodeDto {
    fn from(node: CanvasNodeRecord) -> Self {
        Self {
            id: node.id,
            kind: node.kind,
            position: CanvasPositionDto {
                x: node.position.x,
                y: node.position.y,
            },
            data: node.data,
        }
    }
}

impl From<CanvasNodeDto> for CanvasNodeRecord {
    fn from(node: CanvasNodeDto) -> Self {
        Self {
            id: node.id,
            kind: node.kind,
            position: CanvasPosition {
                x: node.position.x,
                y: node.position.y,
            },
            data: node.data,
        }
    }
}

impl From<CanvasEdgeRecord> for CanvasEdgeDto {
    fn from(edge: CanvasEdgeRecord) -> Self {
        Self {
            id: edge.id,
            source: edge.source,
            target: edge.target,
        }
    }
}

impl From<CanvasEdgeDto> for CanvasEdgeRecord {
    fn from(edge: CanvasEdgeDto) -> Self {
        Self {
            id: edge.id,
            source: edge.source,
            target: edge.target,
        }
    }
}

impl From<CanvasScene> for CanvasSceneDto {
    fn from(scene: CanvasScene) -> Self {
        Self {
            version: scene.version,
            nodes: scene.nodes.into_iter().map(CanvasNodeDto::from).collect(),
            edges: scene.edges.into_iter().map(CanvasEdgeDto::from).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ParsedDrawingSceneDto {
    initial_data: Map<String, Value>,
    extras: Map<String, Value>,
}

impl From<ParsedDrawingScene> for ParsedDrawingSceneDto {
    fn from(scene: ParsedDrawingScene) -> Self {
        Self {
            initial_data: scene.initial_data,
            extras: scene.extras,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CollabIdentityDto {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) color: String,
}

impl From<&CollabIdentity> for CollabIdentityDto {
    fn from(identity: &CollabIdentity) -> Self {
        Self {
            id: identity.id.clone(),
            name: identity.name.clone(),
            color: identity.color.clone(),
        }
    }
}

impl From<CollabIdentityDto> for CollabIdentity {
    fn from(identity: CollabIdentityDto) -> Self {
        Self {
            id: identity.id,
            name: identity.name,
            color: identity.color,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppSettingsDto {
    pub(crate) base_url: Option<String>,
    pub(crate) identity: CollabIdentityDto,
}

impl From<&AppSettings> for AppSettingsDto {
    fn from(settings: &AppSettings) -> Self {
        Self {
            base_url: settings.collab_base_url.clone(),
            identity: CollabIdentityDto::from(&settings.collab_identity),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveAppSettingsInput {
    pub(crate) base_url: Option<String>,
    pub(crate) identity: CollabIdentityDto,
}

impl From<SaveAppSettingsInput> for AppSettings {
    fn from(input: SaveAppSettingsInput) -> Self {
        Self {
            collab_identity: input.identity.into(),
            collab_base_url: input.base_url,
        }
    }
}

#[cfg(test)]
mod tests {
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
}

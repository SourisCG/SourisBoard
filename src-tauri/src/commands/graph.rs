use std::collections::BTreeMap;

use souris_core::graph::{layout_graph, GraphEdge, GraphLayoutPoint, GraphNode};
use tauri::State;

use crate::dto::{GraphDto, GraphLayoutOptionsDto, GraphLayoutPointDto};
use crate::state::{index_error, run_blocking, ActiveVault, AppState};

fn get_graph_in(active: &mut ActiveVault) -> Result<GraphDto, String> {
    let graph = active.index.graph().map_err(index_error)?;
    Ok(GraphDto::from(graph))
}

fn build_layout(
    nodes: &[GraphNode],
    edges: &[GraphEdge],
    options: GraphLayoutOptionsDto,
) -> Vec<GraphLayoutPointDto> {
    let layout: BTreeMap<String, GraphLayoutPoint> =
        layout_graph(nodes, edges, options.into_options());
    layout
        .into_iter()
        .map(|(id, point)| GraphLayoutPointDto {
            id,
            x: point.x,
            y: point.y,
        })
        .collect()
}

#[tauri::command]
pub(crate) async fn get_graph(state: State<'_, AppState>) -> Result<GraphDto, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(get_graph_in)).await
}

#[tauri::command]
pub(crate) async fn get_graph_layout(
    nodes: Vec<GraphNode>,
    edges: Vec<GraphEdge>,
    options: GraphLayoutOptionsDto,
) -> Result<Vec<GraphLayoutPointDto>, String> {
    run_blocking(move || Ok(build_layout(&nodes, &edges, options))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(id: &str) -> GraphNode {
        GraphNode {
            id: id.to_owned(),
            path: format!("notes/{id}.md"),
            title: id.to_owned(),
        }
    }

    fn edge(source: &str, target: &str) -> GraphEdge {
        GraphEdge {
            source: source.to_owned(),
            target: target.to_owned(),
        }
    }

    fn options() -> GraphLayoutOptionsDto {
        GraphLayoutOptionsDto {
            width: Some(800.0),
            height: Some(600.0),
            padding: Some(40.0),
            iterations: Some(25),
        }
    }

    #[test]
    fn returns_an_empty_layout_without_nodes() {
        assert!(build_layout(&[], &[], options()).is_empty());
    }

    #[test]
    fn single_node_is_centered() {
        let points = build_layout(&[node("only")], &[], options());

        assert_eq!(points.len(), 1);
        assert_eq!(points[0].id, "only");
        assert!((points[0].x - 400.0).abs() < 1e-6);
        assert!((points[0].y - 300.0).abs() < 1e-6);
    }

    #[test]
    fn layout_is_deterministic_and_keeps_every_node() {
        let nodes = vec![node("a"), node("b"), node("c"), node("d")];
        let edges = vec![edge("a", "b"), edge("b", "c"), edge("c", "d")];

        let first = build_layout(&nodes, &edges, options());
        let second = build_layout(&nodes, &edges, options());

        assert_eq!(first, second);
        assert_eq!(first.len(), nodes.len());
        for point in &first {
            assert!(point.x.is_finite());
            assert!(point.y.is_finite());
            assert!(point.x >= 40.0 - 1e-6 && point.x <= 800.0 - 40.0 + 1e-6);
            assert!(point.y >= 40.0 - 1e-6 && point.y <= 600.0 - 40.0 + 1e-6);
        }
    }

    #[test]
    fn unknown_edges_do_not_add_points() {
        let nodes = vec![node("a"), node("b")];
        let edges = vec![edge("a", "ghost")];

        let points = build_layout(&nodes, &edges, options());

        assert_eq!(points.len(), 2);
        assert!(points.iter().any(|point| point.id == "a"));
        assert!(points.iter().any(|point| point.id == "b"));
    }

    #[test]
    fn empty_options_use_the_core_defaults() {
        let points = build_layout(&[node("only")], &[], GraphLayoutOptionsDto::default());

        assert_eq!(points.len(), 1);
        assert!((points[0].x - 480.0).abs() < 1e-6);
        assert!((points[0].y - 300.0).abs() < 1e-6);
    }

    #[test]
    fn graph_options_dto_overrides_only_supplied_values() {
        let options = GraphLayoutOptionsDto {
            width: Some(100.0),
            ..GraphLayoutOptionsDto::default()
        }
        .into_options();

        assert_eq!(options.width, 100.0);
        assert_eq!(options.height, 600.0);
        assert_eq!(options.padding, 72.0);
        assert_eq!(options.iterations, None);
    }
}

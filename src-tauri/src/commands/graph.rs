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
#[path = "unit_tests/graph.rs"]
mod tests;

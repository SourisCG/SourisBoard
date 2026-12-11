//! TDD Red tests for the Rust port of `src/lib/graph.ts`.
//!
//! Expected public API (see the implementation hand-off notes):
//!
//! ```ignore
//! pub struct GraphNode { pub id: String, pub path: String, pub title: String }
//! pub struct GraphEdge { pub source: String, pub target: String }
//! pub struct GraphLayoutPoint { pub x: f64, pub y: f64 }
//! pub struct GraphLayoutOptions {
//!     pub width: f64,
//!     pub height: f64,
//!     pub padding: f64,
//!     pub iterations: Option<usize>,
//! }
//! impl Default for GraphLayoutOptions { /* 960, 600, 72, None */ }
//!
//! pub fn graph_node_radius(degree: f64) -> f64;
//! pub fn layout_graph(
//!     nodes: &[GraphNode],
//!     edges: &[GraphEdge],
//!     options: GraphLayoutOptions,
//! ) -> std::collections::BTreeMap<String, GraphLayoutPoint>;
//! ```

use proptest::prelude::*;
use souris_core::graph::{
    graph_node_radius, layout_graph, GraphEdge, GraphLayoutOptions, GraphLayoutPoint, GraphNode,
};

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

fn options() -> GraphLayoutOptions {
    GraphLayoutOptions {
        width: 800.0,
        height: 600.0,
        padding: 40.0,
        iterations: Some(60),
    }
}

fn approx(actual: f64, expected: f64) {
    assert!(
        (actual - expected).abs() < 1e-6,
        "expected {expected}, got {actual}"
    );
}

fn assert_inside(point: &GraphLayoutPoint, options: GraphLayoutOptions) {
    let left = options.padding;
    let right = options.width - options.padding;
    let top = options.padding;
    let bottom = options.height - options.padding;

    assert!(point.x.is_finite(), "x is not finite: {point:?}");
    assert!(point.y.is_finite(), "y is not finite: {point:?}");
    assert!(
        point.x >= left - 1e-6 && point.x <= right + 1e-6,
        "x {} outside [{left}, {right}]",
        point.x
    );
    assert!(
        point.y >= top - 1e-6 && point.y <= bottom + 1e-6,
        "y {} outside [{top}, {bottom}]",
        point.y
    );
}

#[test]
fn no_nodes_produce_an_empty_layout() {
    let layout = layout_graph(&[], &[], options());

    assert!(layout.is_empty());
}

#[test]
fn a_single_node_is_centered() {
    let nodes = [node("only")];

    let layout = layout_graph(&nodes, &[], options());

    assert_eq!(layout.len(), 1);
    let point = layout.get("only").expect("single node must be present");
    approx(point.x, 400.0);
    approx(point.y, 300.0);
}

#[test]
fn all_nodes_receive_a_deterministic_position_inside_the_padding() {
    let nodes: Vec<_> = ["a", "b", "c", "d", "e", "f", "g", "h"]
        .into_iter()
        .map(node)
        .collect();
    let edges = [
        edge("a", "b"),
        edge("b", "c"),
        edge("c", "d"),
        edge("e", "f"),
        edge("f", "g"),
        edge("g", "h"),
        edge("h", "e"),
    ];

    let first = layout_graph(&nodes, &edges, options());
    let second = layout_graph(&nodes, &edges, options());

    assert_eq!(first.len(), nodes.len());
    for node in &nodes {
        assert!(first.contains_key(&node.id), "missing id {}", node.id);
    }
    for point in first.values() {
        assert_inside(point, options());
    }
    assert_eq!(first, second, "layout must be deterministic");
}

#[test]
fn disconnected_components_still_receive_valid_distinct_positions() {
    let nodes: Vec<_> = ["left-a", "left-b", "right-a", "right-b"]
        .into_iter()
        .map(node)
        .collect();
    let edges = [edge("left-a", "left-b"), edge("right-a", "right-b")];

    let layout = layout_graph(&nodes, &edges, options());

    assert_eq!(layout.len(), nodes.len());
    let mut seen = Vec::new();
    for node in &nodes {
        let point = *layout.get(&node.id).expect("node must be laid out");
        assert_inside(&point, options());
        assert!(
            !seen.iter().any(|existing: &GraphLayoutPoint| {
                (existing.x - point.x).abs() < 1e-6 && (existing.y - point.y).abs() < 1e-6
            }),
            "nodes must not overlap exactly: {point:?}"
        );
        seen.push(point);
    }
}

#[test]
fn duplicate_edges_and_self_loops_are_ignored() {
    let nodes: Vec<_> = ["a", "b", "c"].into_iter().map(node).collect();
    let clean_edges = [edge("a", "b"), edge("b", "c")];
    let noisy_edges = [
        edge("a", "b"),
        edge("a", "b"),
        edge("b", "a"),
        edge("a", "a"),
        edge("b", "b"),
        edge("b", "c"),
        edge("missing", "a"),
        edge("a", "missing"),
    ];

    let clean = layout_graph(&nodes, &clean_edges, options());
    let noisy = layout_graph(&nodes, &noisy_edges, options());

    assert_eq!(noisy.len(), nodes.len());
    for node in &nodes {
        assert_inside(noisy.get(&node.id).unwrap(), options());
    }
    // Duplicate directed edges are deduplicated, self-loops are skipped, and
    // edges that reference unknown nodes are ignored, so the layout matches the
    // clean edge set exactly.
    assert_eq!(clean, noisy);
}

#[test]
fn edges_are_ignored_when_there_are_not_enough_nodes() {
    let nodes = [node("a")];
    let edges = [edge("a", "a"), edge("a", "missing")];

    let layout = layout_graph(&nodes, &edges, options());

    assert_eq!(layout.len(), 1);
    approx(layout["a"].x, 400.0);
    approx(layout["a"].y, 300.0);
}

#[test]
fn default_options_place_positions_inside_the_default_frame() {
    let nodes: Vec<_> = ["a", "b", "c", "d", "e"].into_iter().map(node).collect();
    let defaults = GraphLayoutOptions::default();
    let nodes = &nodes;

    let layout = layout_graph(nodes, &[], defaults);

    assert_eq!(layout.len(), nodes.len());
    for point in layout.values() {
        assert_inside(point, defaults);
        assert!(point.x.is_finite());
        assert!(point.y.is_finite());
    }
}

#[test]
fn graph_node_radius_is_clamped_and_monotonic() {
    approx(graph_node_radius(0.0), 7.0);
    approx(graph_node_radius(-5.0), 7.0);
    approx(graph_node_radius(f64::NAN), 7.0);
    approx(graph_node_radius(f64::NEG_INFINITY), 7.0);
    approx(graph_node_radius(f64::INFINITY), 22.0);

    let degrees = [0.0, 0.5, 1.0, 4.0, 9.0, 16.0, 25.0, 100.0, 10_000.0];
    let mut previous = f64::NEG_INFINITY;
    for degree in degrees {
        let radius = graph_node_radius(degree);
        assert!(radius >= 7.0, "radius below minimum for degree {degree}");
        assert!(radius <= 22.0, "radius above maximum for degree {degree}");
        assert!(
            radius >= previous - 1e-9,
            "radius must be non-decreasing: {previous} -> {radius}"
        );
        previous = radius;
    }

    assert!(
        graph_node_radius(1.0) > graph_node_radius(0.0),
        "radius must grow with degree"
    );
}

proptest! {
    #[test]
    fn radius_is_monotonic_and_always_clamped(
        low in 0.0f64..1_000_000.0,
        high in 0.0f64..1_000_000.0,
    ) {
        let (low, high) = if low <= high { (low, high) } else { (high, low) };
        let low_radius = graph_node_radius(low);
        let high_radius = graph_node_radius(high);

        prop_assert!((7.0..=22.0).contains(&low_radius));
        prop_assert!((7.0..=22.0).contains(&high_radius));
        prop_assert!(low_radius <= high_radius + 1e-9);
    }

    #[test]
    fn arbitrary_topologies_produce_finite_deterministic_positions(
        count in 1usize..24,
        pairs in proptest::collection::vec((0usize..24, 0usize..24), 0..40),
    ) {
        let nodes: Vec<_> = (0..count).map(|index| node(&format!("n{index}"))).collect();
        let edges: Vec<_> = pairs
            .iter()
            .map(|(source, target)| edge(&format!("n{source}"), &format!("n{target}")))
            .collect();

        let first = layout_graph(&nodes, &edges, options());
        let second = layout_graph(&nodes, &edges, options());

        prop_assert_eq!(first.len(), count);
        for point in first.values() {
            prop_assert!(point.x.is_finite());
            prop_assert!(point.y.is_finite());
        }
        prop_assert_eq!(first, second);
    }
}

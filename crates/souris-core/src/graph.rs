//! Deterministic force-directed layout for the note link graph.
//!
//! This is a dependency-light port of `src/lib/graph.ts`. Node positions are
//! seeded with a golden-angle spiral and then relaxed with a simple
//! repulsion/spring simulation. The result is always normalized into the
//! requested frame, so every returned point is finite and inside the padding.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};

/// A note node in the graph layout input.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    /// Stable node identity.
    pub id: String,
    /// Vault-relative note path.
    pub path: String,
    /// Human-readable title.
    pub title: String,
}

/// A directed edge between two node ids.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    /// Source node id.
    pub source: String,
    /// Target node id.
    pub target: String,
}

/// A laid-out node position.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct GraphLayoutPoint {
    /// Horizontal coordinate.
    pub x: f64,
    /// Vertical coordinate.
    pub y: f64,
}

/// Optional knobs for [`layout_graph`].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphLayoutOptions {
    /// Frame width in pixels.
    pub width: f64,
    /// Frame height in pixels.
    pub height: f64,
    /// Minimum distance between the frame edge and any node.
    pub padding: f64,
    /// Number of simulation steps. Defaults depend on the node count.
    pub iterations: Option<usize>,
}

impl Default for GraphLayoutOptions {
    fn default() -> Self {
        Self {
            width: DEFAULT_WIDTH,
            height: DEFAULT_HEIGHT,
            padding: DEFAULT_PADDING,
            iterations: None,
        }
    }
}

const GOLDEN_ANGLE: f64 = 2.399_963_229_728_653;
const DEFAULT_WIDTH: f64 = 960.0;
const DEFAULT_HEIGHT: f64 = 600.0;
const DEFAULT_PADDING: f64 = 72.0;
const MIN_RADIUS: f64 = 7.0;
const MAX_RADIUS: f64 = 22.0;

/// Radius of a graph node for its (possibly fractional) degree.
///
/// The result is clamped to `[7, 22]` and is monotonically non-decreasing.
/// Non-finite inputs are clamped instead of producing NaN.
pub fn graph_node_radius(degree: f64) -> f64 {
    let safe_degree = if degree.is_nan() || degree == f64::NEG_INFINITY {
        0.0
    } else {
        degree.max(0.0)
    };
    (MIN_RADIUS + safe_degree.sqrt() * 3.2).clamp(MIN_RADIUS, MAX_RADIUS)
}

/// Computes a deterministic layout for `nodes` and `edges`.
///
/// Duplicate directed edges are ignored, self-loops are skipped, and edges that
/// reference unknown node ids are dropped. The returned map contains every
/// node id exactly once.
pub fn layout_graph(
    nodes: &[GraphNode],
    edges: &[GraphEdge],
    options: GraphLayoutOptions,
) -> BTreeMap<String, GraphLayoutPoint> {
    let width = options.width;
    let height = options.height;
    let padding = options.padding;

    let mut result = BTreeMap::new();

    if nodes.is_empty() {
        return result;
    }

    if nodes.len() == 1 {
        result.insert(
            nodes[0].id.clone(),
            GraphLayoutPoint {
                x: width / 2.0,
                y: height / 2.0,
            },
        );
        return result;
    }

    let count = nodes.len();
    let mut index_by_id = HashMap::with_capacity(count);
    for (index, node) in nodes.iter().enumerate() {
        index_by_id.insert(node.id.as_str(), index);
    }

    let mut xs = vec![0.0_f64; count];
    let mut ys = vec![0.0_f64; count];
    let mut displacement_x = vec![0.0_f64; count];
    let mut displacement_y = vec![0.0_f64; count];
    let radius = width.min(height) * 0.38;

    for (index, (x, y)) in xs.iter_mut().zip(ys.iter_mut()).enumerate() {
        let angle = index as f64 * GOLDEN_ANGLE;
        let distance = radius * (((index as f64) + 0.5) / count as f64).sqrt();
        *x = width / 2.0 + angle.cos() * distance;
        *y = height / 2.0 + angle.sin() * distance;
    }

    let mut spring_keys: HashSet<(usize, usize)> = HashSet::new();
    let mut springs: Vec<(usize, usize)> = Vec::new();
    for edge in edges {
        let (Some(&source), Some(&target)) = (
            index_by_id.get(edge.source.as_str()),
            index_by_id.get(edge.target.as_str()),
        ) else {
            continue;
        };
        if source == target {
            continue;
        }
        let key = (source.min(target), source.max(target));
        if spring_keys.insert(key) {
            springs.push((source, target));
        }
    }

    let iterations = options
        .iterations
        .unwrap_or(if count > 240 { 60 } else { 140 });
    let ideal_distance = ((width * height) / count as f64).sqrt() * 0.9;
    let repulsion = ideal_distance * ideal_distance * 0.55;

    for iteration in 0..iterations {
        displacement_x.fill(0.0);
        displacement_y.fill(0.0);

        for left in 0..count {
            for right in (left + 1)..count {
                let mut dx = xs[left] - xs[right];
                let mut dy = ys[left] - ys[right];
                let mut distance_squared = dx * dx + dy * dy;
                if distance_squared < 0.01 {
                    dx = (left as f64 - right as f64) * 0.1 + 0.1;
                    dy = 0.1;
                    distance_squared = dx * dx + dy * dy;
                }
                let distance = distance_squared.sqrt();
                let force = repulsion / distance_squared;
                let fx = (dx / distance) * force;
                let fy = (dy / distance) * force;
                displacement_x[left] += fx;
                displacement_y[left] += fy;
                displacement_x[right] -= fx;
                displacement_y[right] -= fy;
            }
        }

        for &(source, target) in &springs {
            let dx = xs[target] - xs[source];
            let dy = ys[target] - ys[source];
            let distance = (dx * dx + dy * dy).sqrt().max(0.01);
            let force = ((distance * distance) / ideal_distance) * 0.6;
            let fx = (dx / distance) * force;
            let fy = (dy / distance) * force;
            displacement_x[source] += fx;
            displacement_y[source] += fy;
            displacement_x[target] -= fx;
            displacement_y[target] -= fy;
        }

        let progress = iteration as f64 / iterations as f64;
        let temperature = ((width / 9.0) * (1.0 - progress)).max(1.0);

        for index in 0..count {
            let mut disp_x = displacement_x[index];
            let mut disp_y = displacement_y[index];
            disp_x += (width / 2.0 - xs[index]) * 0.01;
            disp_y += (height / 2.0 - ys[index]) * 0.01;
            let length = (disp_x * disp_x + disp_y * disp_y).sqrt();
            if length > 0.0 {
                let step = length.min(temperature) / length;
                xs[index] += disp_x * step;
                ys[index] += disp_y * step;
            }
        }
    }

    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for (&x, &y) in xs.iter().zip(ys.iter()) {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }

    let inner_width = (width - padding * 2.0).max(1.0);
    let inner_height = (height - padding * 2.0).max(1.0);
    let span_x = max_x - min_x;
    let span_y = max_y - min_y;
    let scale = if span_x > 0.01 && span_y > 0.01 {
        (inner_width / span_x).min(inner_height / span_y)
    } else {
        1.0
    };
    let offset_x = (width - span_x * scale) / 2.0 - min_x * scale;
    let offset_y = (height - span_y * scale) / 2.0 - min_y * scale;

    for (index, node) in nodes.iter().enumerate() {
        result.insert(
            node.id.clone(),
            GraphLayoutPoint {
                x: xs[index] * scale + offset_x,
                y: ys[index] * scale + offset_y,
            },
        );
    }

    result
}

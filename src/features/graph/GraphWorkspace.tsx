import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  LoaderCircle,
  Maximize2,
  Network,
  RefreshCw,
  Search,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { isTauri, type VaultSummary } from "@/shared/lib/tauri";
import {
  getGraphLayout,
  graphApi,
  graphErrorKey,
  graphNodeRadius,
  layoutGraph,
  type GraphData,
  type GraphLayout,
} from "@/features/graph/graph";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { cx } from "@/shared/lib/cx";
import styles from "@/features/graph/GraphWorkspace.module.css";

const VIEW_WIDTH = 960;
const VIEW_HEIGHT = 600;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3;
const ZOOM_STEP = 1.2;

interface GraphView {
  scale: number;
  x: number;
  y: number;
}

interface GraphDrag {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
}

export interface GraphWorkspaceProps {
  vault: VaultSummary;
  onOpenNote?: (path: string, title: string) => void;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function GraphWorkspace({ vault, onOpenNote }: GraphWorkspaceProps) {
  const { t } = useTranslation();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const wheelTargetRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<GraphDrag | null>(null);
  const loadTokenRef = useRef(0);

  const [graph, setGraph] = useState<GraphData | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [view, setView] = useState<GraphView>({ scale: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const loadGraph = useCallback(async () => {
    const token = ++loadTokenRef.current;
    setLoading(true);
    setErrorKey(null);
    try {
      const data = await graphApi.getGraph();
      if (token !== loadTokenRef.current) {
        return;
      }
      setGraph({
        nodes: Array.isArray(data?.nodes) ? data.nodes : [],
        edges: Array.isArray(data?.edges) ? data.edges : [],
      });
      setView({ scale: 1, x: 0, y: 0 });
      setHoveredId(null);
    } catch (cause) {
      if (token === loadTokenRef.current) {
        setGraph(null);
        setErrorKey(graphErrorKey(cause));
      }
    } finally {
      if (token === loadTokenRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph, vault.id, vault.path]);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredNodes = useMemo(() => {
    if (!graph) {
      return [];
    }
    if (!normalizedQuery) {
      return graph.nodes;
    }
    return graph.nodes.filter(
      (node) =>
        node.title.toLowerCase().includes(normalizedQuery) ||
        node.path.toLowerCase().includes(normalizedQuery),
    );
  }, [graph, normalizedQuery]);

  const visibleIds = useMemo(
    () => new Set(filteredNodes.map((node) => node.id)),
    [filteredNodes],
  );

  const visibleEdges = useMemo(() => {
    if (!graph) {
      return [];
    }
    return graph.edges.filter(
      (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target),
    );
  }, [graph, visibleIds]);

  const [positions, setPositions] = useState<GraphLayout>(() => new Map());

  useEffect(() => {
    if (!graph) {
      setPositions(new Map());
      return;
    }
    let cancelled = false;
    if (!isTauri) {
      setPositions(layoutGraph(graph.nodes, graph.edges));
      return;
    }
    void getGraphLayout(graph.nodes, graph.edges)
      .then((layout) => {
        if (!cancelled) {
          setPositions(layout);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPositions(new Map());
        }
      });
    return () => {
      cancelled = true;
    };
  }, [graph]);

  const degrees = useMemo(() => {
    const counts = new Map<string, number>();
    if (!graph) {
      return counts;
    }
    for (const node of graph.nodes) {
      counts.set(node.id, 0);
    }
    for (const edge of graph.edges) {
      counts.set(edge.source, (counts.get(edge.source) ?? 0) + 1);
      counts.set(edge.target, (counts.get(edge.target) ?? 0) + 1);
    }
    return counts;
  }, [graph]);

  const neighbors = useMemo(() => {
    const result = new Set<string>();
    if (!graph || !hoveredId) {
      return result;
    }
    for (const edge of graph.edges) {
      if (edge.source === hoveredId) {
        result.add(edge.target);
      } else if (edge.target === hoveredId) {
        result.add(edge.source);
      }
    }
    return result;
  }, [graph, hoveredId]);

  const zoomBy = useCallback((factor: number) => {
    setView((current) => {
      const nextScale = clamp(current.scale * factor, MIN_ZOOM, MAX_ZOOM);
      const centerX = VIEW_WIDTH / 2;
      const centerY = VIEW_HEIGHT / 2;
      const ratio = nextScale / current.scale;
      return {
        scale: nextScale,
        x: centerX - (centerX - current.x) * ratio,
        y: centerY - (centerY - current.y) * ratio,
      };
    });
  }, []);

  const resetView = useCallback(() => {
    setView({ scale: 1, x: 0, y: 0 });
  }, []);

  const handleWheel = useCallback((event: WheelEvent) => {
    const svg = svgRef.current;
    const rect = svg?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return;
    }
    event.preventDefault();
    const cursorX = ((event.clientX - rect.left) / rect.width) * VIEW_WIDTH;
    const cursorY = ((event.clientY - rect.top) / rect.height) * VIEW_HEIGHT;
    const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
    setView((current) => {
      const nextScale = clamp(current.scale * factor, MIN_ZOOM, MAX_ZOOM);
      if (nextScale === current.scale) {
        return current;
      }
      const ratio = nextScale / current.scale;
      return {
        scale: nextScale,
        x: cursorX - (cursorX - current.x) * ratio,
        y: cursorY - (cursorY - current.y) * ratio,
      };
    });
  }, []);

  const setSvgRef = useCallback(
    (node: SVGSVGElement | null) => {
      if (wheelTargetRef.current) {
        wheelTargetRef.current.removeEventListener("wheel", handleWheel);
        wheelTargetRef.current = null;
      }
      svgRef.current = node;
      if (node) {
        node.addEventListener("wheel", handleWheel, { passive: false });
        wheelTargetRef.current = node;
      }
    },
    [handleWheel],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<SVGRectElement>) => {
      if (event.button !== 0) {
        return;
      }
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: view.x,
        originY: view.y,
      };
      setDragging(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        dragRef.current = null;
        setDragging(false);
      }
    },
    [view.x, view.y],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<SVGRectElement>) => {
      const drag = dragRef.current;
      const svg = svgRef.current;
      if (!drag || drag.pointerId !== event.pointerId || !svg) {
        return;
      }
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }
      const deltaX = ((event.clientX - drag.startX) / rect.width) * VIEW_WIDTH;
      const deltaY = ((event.clientY - drag.startY) / rect.height) * VIEW_HEIGHT;
      setView((current) => ({
        ...current,
        x: drag.originX + deltaX,
        y: drag.originY + deltaY,
      }));
    },
    [],
  );

  const handlePointerUp = useCallback((event: ReactPointerEvent<SVGRectElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      return;
    }
  }, []);

  const openNode = useCallback(
    (path: string, title: string) => {
      onOpenNote?.(path, title);
    },
    [onOpenNote],
  );

  const handleNodeKeyDown = useCallback(
    (event: ReactKeyboardEvent<SVGGElement>, path: string, title: string) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openNode(path, title);
      }
    },
    [openNode],
  );

  const hasGraph = Boolean(graph && graph.nodes.length > 0);
  const hasMatches = hasGraph && filteredNodes.length > 0;

  return (
    <main className={styles.workspace}>
      <header className={styles.topbar}>
        <span className={styles.topbarIcon} aria-hidden="true">
          <Network />
        </span>
        <div className={styles.topbarHeading}>
          <h1>{t("graph.title")}</h1>
          <p>{t("graph.subtitle")}</p>
        </div>
        <div className={styles.topbarActions}>
          <IconButton
            label={t("graph.refresh")}
            icon={
              <RefreshCw
                className={loading ? styles.spinning : undefined}
                aria-hidden="true"
              />
            }
            onClick={() => {
              void loadGraph();
            }}
            disabled={loading}
          />
        </div>
      </header>

      <div className={styles.toolbar}>
        <div className={styles.searchBox}>
          <Search className={styles.searchIcon} aria-hidden="true" />
          <input
            type="search"
            className={styles.searchInput}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setQuery("");
              }
            }}
            placeholder={t("graph.searchPlaceholder")}
            aria-label={t("graph.searchLabel")}
          />
          {query ? (
            <button
              type="button"
              className={styles.clearButton}
              aria-label={t("graph.clearSearch")}
              title={t("graph.clearSearch")}
              onClick={() => setQuery("")}
            >
              <X aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <span className={styles.count}>
          {t("graph.stats", {
            nodes: filteredNodes.length,
            edges: visibleEdges.length,
          })}
        </span>
        <div
          className={styles.zoomControls}
          role="group"
          aria-label={t("graph.zoomControls")}
        >
          <IconButton
            label={t("graph.zoomOut")}
            icon={<ZoomOut aria-hidden="true" />}
            size="sm"
            onClick={() => zoomBy(1 / ZOOM_STEP)}
            disabled={!hasMatches}
          />
          <IconButton
            label={t("graph.zoomIn")}
            icon={<ZoomIn aria-hidden="true" />}
            size="sm"
            onClick={() => zoomBy(ZOOM_STEP)}
            disabled={!hasMatches}
          />
          <IconButton
            label={t("graph.fitView")}
            icon={<Maximize2 aria-hidden="true" />}
            size="sm"
            onClick={resetView}
            disabled={!hasMatches}
          />
        </div>
      </div>

      <div
        className={cx(styles.body, dragging && styles.dragging)}
        aria-busy={loading || undefined}
      >
        {loading ? (
          <div className={styles.state} role="status">
            <LoaderCircle className={styles.spinner} aria-hidden="true" />
            <strong>{t("graph.loading")}</strong>
            <span>{vault.name}</span>
          </div>
        ) : errorKey ? (
          <div className={cx(styles.state, styles.error)} role="alert">
            <AlertTriangle aria-hidden="true" />
            <strong>{t("graph.errorTitle")}</strong>
            <span>{t(`errors.${errorKey}`)}</span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void loadGraph();
              }}
            >
              {t("common.retry")}
            </Button>
          </div>
        ) : !hasGraph ? (
          <div className={styles.state}>
            <span className={styles.stateIcon} aria-hidden="true">
              <Network />
            </span>
            <strong>{t("graph.emptyTitle")}</strong>
            <span>{t("graph.emptyBody")}</span>
          </div>
        ) : !hasMatches ? (
          <div className={styles.state}>
            <span className={styles.stateIcon} aria-hidden="true">
              <Sparkles />
            </span>
            <strong>{t("graph.noMatchesTitle")}</strong>
            <span>{t("graph.noMatchesBody", { query: query.trim() })}</span>
            <Button variant="secondary" size="sm" onClick={() => setQuery("")}>
              {t("graph.clearSearch")}
            </Button>
          </div>
        ) : (
          <svg
            ref={setSvgRef}
            className={styles.canvas}
            viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
            role="group"
            aria-label={t("graph.canvasLabel")}
          >
            <rect
              className={styles.panSurface}
              width={VIEW_WIDTH}
              height={VIEW_HEIGHT}
              aria-hidden="true"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
            <g
              transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}
            >
              <g className={styles.edges}>
                {visibleEdges.map((edge, index) => {
                  const source = positions.get(edge.source);
                  const target = positions.get(edge.target);
                  if (!source || !target) {
                    return null;
                  }
                  const active =
                    hoveredId !== null &&
                    (edge.source === hoveredId || edge.target === hoveredId);
                  const dimmed = hoveredId !== null && !active;
                  return (
                    <line
                      key={`${edge.source}:${edge.target}:${index}`}
                      className={cx(
                        styles.edge,
                        active && styles.edgeActive,
                        dimmed && styles.edgeDimmed,
                      )}
                      x1={source.x}
                      y1={source.y}
                      x2={target.x}
                      y2={target.y}
                    />
                  );
                })}
              </g>
              <g className={styles.nodes}>
                {filteredNodes.map((node) => {
                  const position = positions.get(node.id);
                  if (!position) {
                    return null;
                  }
                  const radius = graphNodeRadius(degrees.get(node.id) ?? 0);
                  const hovered = hoveredId === node.id;
                  const neighbor = neighbors.has(node.id);
                  const dimmed = hoveredId !== null && !hovered && !neighbor;
                  return (
                    <g
                      key={node.id}
                      className={cx(
                        styles.node,
                        hovered && styles.nodeHovered,
                        neighbor && styles.nodeNeighbor,
                        dimmed && styles.nodeDimmed,
                      )}
                      transform={`translate(${position.x} ${position.y})`}
                      role="button"
                      tabIndex={0}
                      aria-label={node.title}
                      onClick={() => openNode(node.path, node.title)}
                      onKeyDown={(event) =>
                        handleNodeKeyDown(event, node.path, node.title)
                      }
                      onMouseEnter={() => setHoveredId(node.id)}
                      onMouseLeave={() =>
                        setHoveredId((current) =>
                          current === node.id ? null : current,
                        )
                      }
                      onFocus={() => setHoveredId(node.id)}
                      onBlur={() =>
                        setHoveredId((current) =>
                          current === node.id ? null : current,
                        )
                      }
                    >
                      <title>
                        {t("graph.openNoteNamed", { title: node.title })}
                      </title>
                      <circle
                        r={radius + 10}
                        className={styles.nodeHit}
                        aria-hidden="true"
                      />
                      <circle r={radius} className={styles.nodeCircle} />
                      <text
                        x={radius + 8}
                        y={4}
                        className={styles.nodeLabel}
                      >
                        {node.title}
                      </text>
                    </g>
                  );
                })}
              </g>
            </g>
          </svg>
        )}
      </div>
    </main>
  );
}

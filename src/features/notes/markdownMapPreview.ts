export type GeoPosition = [number, number];

export type ParsedGeoGeometry =
  | { kind: "Point"; coordinates: GeoPosition }
  | { kind: "MultiPoint"; coordinates: GeoPosition[] }
  | { kind: "LineString"; coordinates: GeoPosition[] }
  | { kind: "MultiLineString"; coordinates: GeoPosition[][] }
  | { kind: "Polygon"; coordinates: GeoPosition[][] }
  | { kind: "MultiPolygon"; coordinates: GeoPosition[][][] };

export interface ParsedGeoFeature {
  geometry: ParsedGeoGeometry;
  properties: Record<string, unknown>;
}

const TILE_SIZE = 256;
const MIN_ZOOM = 1;
const MAX_ZOOM = 17;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function toPosition(value: unknown): GeoPosition | null {
  if (!Array.isArray(value) || value.length < 2) {
    return null;
  }
  const lon = Number(value[0]);
  const lat = Number(value[1]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    return null;
  }
  return [
    Math.max(-180, Math.min(180, lon)),
    Math.max(-85.05112878, Math.min(85.05112878, lat)),
  ];
}

function toLine(value: unknown): GeoPosition[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map(toPosition).filter((pos): pos is GeoPosition => pos !== null);
}

function toRings(value: unknown): GeoPosition[][] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map(toLine).filter((ring) => ring.length > 0);
}

function toPolygonList(value: unknown): GeoPosition[][][] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map(toRings).filter((poly) => poly.length > 0);
}

function parseGeometry(value: unknown): ParsedGeoGeometry[] {
  if (!isRecord(value) || typeof value.type !== "string") {
    return [];
  }
  switch (value.type) {
    case "Point": {
      const pos = toPosition(value.coordinates);
      return pos ? [{ kind: "Point", coordinates: pos }] : [];
    }
    case "MultiPoint": {
      const coords = toLine(value.coordinates);
      return coords.length > 0 ? [{ kind: "MultiPoint", coordinates: coords }] : [];
    }
    case "LineString": {
      const coords = toLine(value.coordinates);
      return coords.length > 0 ? [{ kind: "LineString", coordinates: coords }] : [];
    }
    case "MultiLineString": {
      const coords = toRings(value.coordinates);
      return coords.length > 0 ? [{ kind: "MultiLineString", coordinates: coords }] : [];
    }
    case "Polygon": {
      const coords = toRings(value.coordinates);
      return coords.length > 0 ? [{ kind: "Polygon", coordinates: coords }] : [];
    }
    case "MultiPolygon": {
      const coords = toPolygonList(value.coordinates);
      return coords.length > 0 ? [{ kind: "MultiPolygon", coordinates: coords }] : [];
    }
    case "GeometryCollection": {
      if (!Array.isArray(value.geometries)) {
        return [];
      }
      return value.geometries.flatMap(parseGeometry);
    }
    default:
      return [];
  }
}

function decodeTopoArcs(
  arcsRaw: unknown,
  transformRaw: unknown,
): GeoPosition[][] {
  if (!Array.isArray(arcsRaw)) {
    return [];
  }
  const transform = isRecord(transformRaw) ? transformRaw : null;
  const scale: [number, number] = Array.isArray(transform?.scale)
    ? [Number(transform.scale[0]) || 1, Number(transform.scale[1]) || 1]
    : [1, 1];
  const translate: [number, number] = Array.isArray(transform?.translate)
    ? [Number(transform.translate[0]) || 0, Number(transform.translate[1]) || 0]
    : [0, 0];

  return arcsRaw.map((arc) => {
    if (!Array.isArray(arc)) {
      return [];
    }
    let x = 0;
    let y = 0;
    const points: GeoPosition[] = [];
    for (const delta of arc) {
      if (!Array.isArray(delta) || delta.length < 2) {
        continue;
      }
      if (transform) {
        x += Number(delta[0]) || 0;
        y += Number(delta[1]) || 0;
        const pos = toPosition([x * scale[0] + translate[0], y * scale[1] + translate[1]]);
        if (pos) {
          points.push(pos);
        }
      } else {
        const pos = toPosition(delta);
        if (pos) {
          points.push(pos);
        }
      }
    }
    return points;
  });
}

function stitchTopoArcs(arcIndices: unknown, arcs: GeoPosition[][]): GeoPosition[] {
  if (!Array.isArray(arcIndices)) {
    return [];
  }
  const result: GeoPosition[] = [];
  for (const rawIndex of arcIndices) {
    const idx = Number(rawIndex);
    if (!Number.isInteger(idx)) {
      continue;
    }
    const arc = arcs[idx < 0 ? ~idx : idx];
    if (!arc || arc.length === 0) {
      continue;
    }
    const directed = idx < 0 ? [...arc].reverse() : arc;
    if (result.length > 0) {
      result.push(...directed.slice(1));
    } else {
      result.push(...directed);
    }
  }
  return result;
}

function parseTopoObject(
  obj: unknown,
  arcs: GeoPosition[][],
): ParsedGeoFeature[] {
  if (!isRecord(obj) || typeof obj.type !== "string") {
    return [];
  }
  const props = isRecord(obj.properties) ? obj.properties : {};
  switch (obj.type) {
    case "GeometryCollection": {
      if (!Array.isArray(obj.geometries)) {
        return [];
      }
      return obj.geometries.flatMap((item) => parseTopoObject(item, arcs));
    }
    case "Point": {
      const pos = toPosition(obj.coordinates);
      return pos
        ? [{ geometry: { kind: "Point", coordinates: pos }, properties: props }]
        : [];
    }
    case "MultiPoint": {
      const coords = toLine(obj.coordinates);
      return coords.length > 0
        ? [{ geometry: { kind: "MultiPoint", coordinates: coords }, properties: props }]
        : [];
    }
    case "LineString": {
      const coords = stitchTopoArcs(obj.arcs, arcs);
      return coords.length > 0
        ? [{ geometry: { kind: "LineString", coordinates: coords }, properties: props }]
        : [];
    }
    case "MultiLineString": {
      const rings = Array.isArray(obj.arcs)
        ? obj.arcs.map((line) => stitchTopoArcs(line, arcs)).filter((l) => l.length > 0)
        : [];
      return rings.length > 0
        ? [{ geometry: { kind: "MultiLineString", coordinates: rings }, properties: props }]
        : [];
    }
    case "Polygon": {
      const rings = Array.isArray(obj.arcs)
        ? obj.arcs.map((ring) => stitchTopoArcs(ring, arcs)).filter((r) => r.length > 0)
        : [];
      return rings.length > 0
        ? [{ geometry: { kind: "Polygon", coordinates: rings }, properties: props }]
        : [];
    }
    case "MultiPolygon": {
      const polys = Array.isArray(obj.arcs)
        ? obj.arcs
            .map((poly) =>
              Array.isArray(poly)
                ? poly
                    .map((ring) => stitchTopoArcs(ring, arcs))
                    .filter((r) => r.length > 0)
                : [],
            )
            .filter((p) => p.length > 0)
        : [];
      return polys.length > 0
        ? [{ geometry: { kind: "MultiPolygon", coordinates: polys }, properties: props }]
        : [];
    }
    default:
      return [];
  }
}

export function parseGeoJsonFeatures(raw: string): ParsedGeoFeature[] {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed) || typeof parsed.type !== "string") {
    throw new Error("Invalid GeoJSON object");
  }

  if (parsed.type === "FeatureCollection") {
    if (!Array.isArray(parsed.features)) {
      return [];
    }
    return parsed.features.flatMap((feature) => {
      if (!isRecord(feature)) {
        return [];
      }
      const props = isRecord(feature.properties) ? feature.properties : {};
      return parseGeometry(feature.geometry).map((geometry) => ({
        geometry,
        properties: props,
      }));
    });
  }

  if (parsed.type === "Feature") {
    const props = isRecord(parsed.properties) ? parsed.properties : {};
    return parseGeometry(parsed.geometry).map((geometry) => ({
      geometry,
      properties: props,
    }));
  }

  if (parsed.type === "Topology") {
    const arcs = decodeTopoArcs(parsed.arcs, parsed.transform);
    const objects = isRecord(parsed.objects) ? Object.values(parsed.objects) : [];
    return objects.flatMap((obj) => parseTopoObject(obj, arcs));
  }

  return parseGeometry(parsed).map((geometry) => ({
    geometry,
    properties: {},
  }));
}

function collectPositions(features: ParsedGeoFeature[]): GeoPosition[] {
  const positions: GeoPosition[] = [];
  for (const { geometry } of features) {
    switch (geometry.kind) {
      case "Point":
        positions.push(geometry.coordinates);
        break;
      case "MultiPoint":
      case "LineString":
        positions.push(...geometry.coordinates);
        break;
      case "MultiLineString":
      case "Polygon":
        for (const ring of geometry.coordinates) {
          positions.push(...ring);
        }
        break;
      case "MultiPolygon":
        for (const poly of geometry.coordinates) {
          for (const ring of poly) {
            positions.push(...ring);
          }
        }
        break;
    }
  }
  return positions;
}

function lonToWorldX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * TILE_SIZE * 2 ** zoom;
}

function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  const merc = Math.log(Math.tan(Math.PI / 4 + rad / 2));
  return ((1 - merc / Math.PI) / 2) * TILE_SIZE * 2 ** zoom;
}

function computeInitialView(
  positions: GeoPosition[],
  width: number,
  height: number,
): { centerLon: number; centerLat: number; zoom: number } {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (const [lon, lat] of positions) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;

  if (Math.abs(maxLon - minLon) < 1e-6 && Math.abs(maxLat - minLat) < 1e-6) {
    return { centerLon, centerLat, zoom: 13 };
  }

  for (let zoom = 15; zoom >= MIN_ZOOM; zoom -= 1) {
    const dx = Math.abs(lonToWorldX(maxLon, zoom) - lonToWorldX(minLon, zoom));
    const dy = Math.abs(latToWorldY(minLat, zoom) - latToWorldY(maxLat, zoom));
    if (dx <= width * 0.72 && dy <= height * 0.72) {
      return { centerLon, centerLat, zoom };
    }
  }

  return { centerLon, centerLat, zoom: MIN_ZOOM };
}

function describeProperties(properties: Record<string, unknown>): string {
  const preferred = ["name", "title", "label", "description"];
  for (const key of preferred) {
    const val = properties[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  const entries = Object.entries(properties).slice(0, 3);
  return entries.map(([k, v]) => `${k}: ${String(v)}`).join(" · ");
}

export function renderGeoJsonMap(content: string, isDark: boolean): HTMLElement {
  const container = document.createElement("div");
  container.setAttribute("data-geojson-map", "true");
  container.style.position = "relative";
  container.style.width = "100%";
  container.style.height = "340px";
  container.style.borderRadius = "10px";
  container.style.overflow = "hidden";
  container.style.border = isDark
    ? "1px solid rgba(189, 147, 249, 0.25)"
    : "1px solid rgba(100, 74, 201, 0.22)";
  container.style.background = isDark ? "#21222c" : "#eef2f6";
  container.style.userSelect = "none";
  container.style.cursor = "grab";

  let features: ParsedGeoFeature[];
  try {
    features = parseGeoJsonFeatures(content);
  } catch (cause) {
    const errorBox = document.createElement("div");
    errorBox.style.padding = "16px";
    errorBox.style.fontSize = "13px";
    errorBox.style.color = isDark ? "#ff5555" : "#cb3a2a";
    errorBox.textContent =
      cause instanceof Error
        ? `GeoJSON error: ${cause.message}`
        : "Invalid GeoJSON / TopoJSON data";
    container.style.height = "auto";
    container.appendChild(errorBox);
    return container;
  }

  const positions = collectPositions(features);
  if (positions.length === 0) {
    const emptyBox = document.createElement("div");
    emptyBox.style.padding = "16px";
    emptyBox.style.fontSize = "13px";
    emptyBox.style.color = isDark ? "#b8b4d0" : "#5d6488";
    emptyBox.textContent = "GeoJSON contains no coordinates to display.";
    container.style.height = "auto";
    container.appendChild(emptyBox);
    return container;
  }

  const viewportWidth = 640;
  const viewportHeight = 340;
  const initialView = computeInitialView(positions, viewportWidth, viewportHeight);
  let zoom = initialView.zoom;
  let centerWorldX = lonToWorldX(initialView.centerLon, zoom);
  let centerWorldY = latToWorldY(initialView.centerLat, zoom);
  let offlineFallback = false;

  const tileLayer = document.createElement("div");
  tileLayer.style.position = "absolute";
  tileLayer.style.inset = "0";
  tileLayer.style.pointerEvents = "none";
  if (isDark) {
    tileLayer.style.filter = "brightness(0.84) contrast(1.06) saturate(0.85)";
  }

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.style.position = "absolute";
  svg.style.inset = "0";
  svg.style.display = "block";

  const tooltip = document.createElement("div");
  tooltip.style.position = "absolute";
  tooltip.style.left = "12px";
  tooltip.style.bottom = "12px";
  tooltip.style.maxWidth = "calc(100% - 140px)";
  tooltip.style.padding = "5px 9px";
  tooltip.style.borderRadius = "6px";
  tooltip.style.fontSize = "12px";
  tooltip.style.fontWeight = "500";
  tooltip.style.pointerEvents = "none";
  tooltip.style.background = isDark
    ? "rgba(40, 42, 54, 0.92)"
    : "rgba(255, 255, 255, 0.94)";
  tooltip.style.color = isDark ? "#f8f8f2" : "#1f1f28";
  tooltip.style.border = isDark
    ? "1px solid rgba(255,255,255,0.12)"
    : "1px solid rgba(31,31,40,0.12)";
  tooltip.style.display = "none";

  const controls = document.createElement("div");
  controls.style.position = "absolute";
  controls.style.top = "10px";
  controls.style.right = "10px";
  controls.style.display = "flex";
  controls.style.flexDirection = "column";
  controls.style.gap = "4px";
  controls.style.zIndex = "2";

  const badge = document.createElement("div");
  badge.style.position = "absolute";
  badge.style.right = "10px";
  badge.style.bottom = "8px";
  badge.style.padding = "2px 6px";
  badge.style.borderRadius = "4px";
  badge.style.fontSize = "10px";
  badge.style.background = isDark
    ? "rgba(40, 42, 54, 0.78)"
    : "rgba(255, 255, 255, 0.85)";
  badge.style.color = isDark ? "#b8b4d0" : "#5d6488";
  badge.textContent = "© OpenStreetMap";

  const makeBtn = (label: string, title: string, onClick: () => void) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.style.width = "28px";
    btn.style.height = "28px";
    btn.style.borderRadius = "6px";
    btn.style.display = "grid";
    btn.style.placeItems = "center";
    btn.style.fontSize = "14px";
    btn.style.fontWeight = "600";
    btn.style.cursor = "pointer";
    btn.style.background = isDark ? "#282a36" : "#ffffff";
    btn.style.color = isDark ? "#f8f8f2" : "#1f1f28";
    btn.style.border = isDark
      ? "1px solid rgba(255,255,255,0.14)"
      : "1px solid rgba(31,31,40,0.16)";
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick();
    });
    return btn;
  };

  const renderScene = () => {
    const width = container.clientWidth || viewportWidth;
    const height = container.clientHeight || viewportHeight;
    const worldSize = TILE_SIZE * 2 ** zoom;
    const topLeftX = centerWorldX - width / 2;
    const topLeftY = centerWorldY - height / 2;

    tileLayer.replaceChildren();
    if (!offlineFallback) {
      const tileCount = 2 ** zoom;
      const minTileX = Math.floor(topLeftX / TILE_SIZE);
      const maxTileX = Math.floor((topLeftX + width) / TILE_SIZE);
      const minTileY = Math.max(0, Math.floor(topLeftY / TILE_SIZE));
      const maxTileY = Math.min(tileCount - 1, Math.floor((topLeftY + height) / TILE_SIZE));

      for (let ty = minTileY; ty <= maxTileY; ty += 1) {
        for (let tx = minTileX; tx <= maxTileX; tx += 1) {
          const wrappedX = ((tx % tileCount) + tileCount) % tileCount;
          const img = document.createElement("img");
          img.alt = "";
          img.draggable = false;
          img.style.position = "absolute";
          img.style.width = `${TILE_SIZE}px`;
          img.style.height = `${TILE_SIZE}px`;
          img.style.left = `${tx * TILE_SIZE - topLeftX}px`;
          img.style.top = `${ty * TILE_SIZE - topLeftY}px`;
          img.referrerPolicy = "no-referrer";
          img.src = `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`;
          img.addEventListener("error", () => {
            if (!offlineFallback) {
              offlineFallback = true;
              badge.textContent = "Offline vector view";
              renderScene();
            }
          });
          tileLayer.appendChild(img);
        }
      }
    }

    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.replaceChildren();

    if (offlineFallback) {
      const gridColor = isDark ? "rgba(189, 147, 249, 0.1)" : "rgba(100, 74, 201, 0.1)";
      for (let gx = 0; gx < width; gx += 48) {
        const line = document.createElementNS(svgNS, "line");
        line.setAttribute("x1", String(gx));
        line.setAttribute("y1", "0");
        line.setAttribute("x2", String(gx));
        line.setAttribute("y2", String(height));
        line.setAttribute("stroke", gridColor);
        svg.appendChild(line);
      }
      for (let gy = 0; gy < height; gy += 48) {
        const line = document.createElementNS(svgNS, "line");
        line.setAttribute("x1", "0");
        line.setAttribute("y1", String(gy));
        line.setAttribute("x2", String(width));
        line.setAttribute("y2", String(gy));
        line.setAttribute("stroke", gridColor);
        svg.appendChild(line);
      }
    }

    const project = ([lon, lat]: GeoPosition): [number, number] => {
      let px = lonToWorldX(lon, zoom) - topLeftX;
      while (px < -worldSize / 2) px += worldSize;
      while (px > width + worldSize / 2) px -= worldSize;
      const py = latToWorldY(lat, zoom) - topLeftY;
      return [px, py];
    };

    const strokeAccent = isDark ? "#8be9fd" : "#036a96";
    const fillAccent = isDark ? "rgba(189, 147, 249, 0.25)" : "rgba(100, 74, 201, 0.2)";
    const polygonStroke = isDark ? "#bd93f9" : "#644ac9";
    const pinFill = isDark ? "#ff79c6" : "#644ac9";

    const showProps = (props: Record<string, unknown>) => {
      const text = describeProperties(props);
      if (text) {
        tooltip.textContent = text;
        tooltip.style.display = "block";
      }
    };

    for (const feature of features) {
      const { geometry, properties } = feature;
      if (geometry.kind === "Polygon" || geometry.kind === "MultiPolygon") {
        const polys =
          geometry.kind === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
        for (const poly of polys) {
          const d = poly
            .map((ring) =>
              ring
                .map((pos, idx) => {
                  const [x, y] = project(pos);
                  return `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
                })
                .join(" ") + " Z",
            )
            .join(" ");
          const pathEl = document.createElementNS(svgNS, "path");
          pathEl.setAttribute("d", d);
          pathEl.setAttribute("fill", fillAccent);
          pathEl.setAttribute("stroke", polygonStroke);
          pathEl.setAttribute("stroke-width", "2");
          pathEl.addEventListener("mouseenter", () => showProps(properties));
          svg.appendChild(pathEl);
        }
      } else if (geometry.kind === "LineString" || geometry.kind === "MultiLineString") {
        const lines =
          geometry.kind === "LineString" ? [geometry.coordinates] : geometry.coordinates;
        for (const line of lines) {
          const points = line
            .map((pos) => {
              const [x, y] = project(pos);
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(" ");
          const polyEl = document.createElementNS(svgNS, "polyline");
          polyEl.setAttribute("points", points);
          polyEl.setAttribute("fill", "none");
          polyEl.setAttribute("stroke", strokeAccent);
          polyEl.setAttribute("stroke-width", "3");
          polyEl.setAttribute("stroke-linecap", "round");
          polyEl.setAttribute("stroke-linejoin", "round");
          polyEl.addEventListener("mouseenter", () => showProps(properties));
          svg.appendChild(polyEl);
        }
      } else {
        const pts =
          geometry.kind === "Point" ? [geometry.coordinates] : geometry.coordinates;
        for (const pt of pts) {
          const [cx, cy] = project(pt);
          const circle = document.createElementNS(svgNS, "circle");
          circle.setAttribute("cx", cx.toFixed(1));
          circle.setAttribute("cy", cy.toFixed(1));
          circle.setAttribute("r", "6");
          circle.setAttribute("fill", pinFill);
          circle.setAttribute("stroke", "#ffffff");
          circle.setAttribute("stroke-width", "2");
          circle.style.cursor = "pointer";
          circle.addEventListener("mouseenter", () => showProps(properties));
          circle.addEventListener("click", (event) => {
            event.stopPropagation();
            showProps(properties);
          });
          svg.appendChild(circle);
        }
      }
    }
  };

  const setZoom = (nextZoom: number) => {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    if (clamped === zoom) {
      return;
    }
    const scale = 2 ** (clamped - zoom);
    centerWorldX *= scale;
    centerWorldY *= scale;
    zoom = clamped;
    renderScene();
  };

  controls.appendChild(makeBtn("+", "Zoom in", () => setZoom(zoom + 1)));
  controls.appendChild(makeBtn("−", "Zoom out", () => setZoom(zoom - 1)));
  controls.appendChild(
    makeBtn("⟲", "Reset map view", () => {
      zoom = initialView.zoom;
      centerWorldX = lonToWorldX(initialView.centerLon, zoom);
      centerWorldY = latToWorldY(initialView.centerLat, zoom);
      renderScene();
    }),
  );

  let dragging = false;
  let activePointerId: number | null = null;
  let lastX = 0;
  let lastY = 0;

  container.addEventListener("pointerdown", (event) => {
    dragging = true;
    activePointerId = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
    container.style.cursor = "grabbing";
    try {
      container.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic events in tests or unsupported environments.
    }
  });

  container.addEventListener("pointermove", (event) => {
    if (!dragging || (activePointerId !== null && event.pointerId !== activePointerId)) {
      return;
    }
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    centerWorldX -= dx;
    centerWorldY -= dy;
    renderScene();
  });

  const endDrag = (event: PointerEvent) => {
    if (!dragging || (activePointerId !== null && event.pointerId !== activePointerId)) {
      return;
    }
    dragging = false;
    activePointerId = null;
    container.style.cursor = "grab";
    try {
      container.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore if pointer capture is already released.
    }
  };

  container.addEventListener("pointerup", endDrag);
  container.addEventListener("pointercancel", endDrag);

  container.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        setZoom(zoom + (event.deltaY < 0 ? 1 : -1));
      }
    },
    { passive: false },
  );

  container.appendChild(tileLayer);
  container.appendChild(svg);
  container.appendChild(tooltip);
  container.appendChild(controls);
  container.appendChild(badge);
  renderScene();

  return container;
}

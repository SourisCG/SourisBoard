import { describe, expect, it } from "vitest";
import {
  parseGeoJsonFeatures,
  renderGeoJsonMap,
} from "@/features/notes/markdown/markdownMapPreview";

describe("markdownMapPreview", () => {
  it("parses GeoJSON FeatureCollection geometries and properties", () => {
    const features = parseGeoJsonFeatures(
      JSON.stringify({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { name: "CDMX" },
            geometry: { type: "Point", coordinates: [-99.1332, 19.4326] },
          },
          {
            type: "Feature",
            properties: { name: "Route" },
            geometry: {
              type: "LineString",
              coordinates: [
                [-99.13, 19.43],
                [-99.15, 19.44],
              ],
            },
          },
        ],
      }),
    );

    expect(features).toHaveLength(2);
    expect(features[0]?.geometry).toEqual({
      kind: "Point",
      coordinates: [-99.1332, 19.4326],
    });
    expect(features[0]?.properties).toEqual({ name: "CDMX" });
    expect(features[1]?.geometry.kind).toBe("LineString");
  });

  it("parses quantized TopoJSON topologies", () => {
    const features = parseGeoJsonFeatures(
      JSON.stringify({
        type: "Topology",
        transform: { scale: [0.01, 0.01], translate: [-99, 19] },
        arcs: [
          [
            [0, 0],
            [10, 10],
          ],
        ],
        objects: {
          track: {
            type: "LineString",
            arcs: [0],
            properties: { name: "Path" },
          },
        },
      }),
    );

    expect(features).toHaveLength(1);
    expect(features[0]?.geometry).toEqual({
      kind: "LineString",
      coordinates: [
        [-99, 19],
        [-98.9, 19.1],
      ],
    });
  });

  it("renders an interactive SVG map container and shows an error on invalid JSON", () => {
    const valid = renderGeoJsonMap(
      JSON.stringify({
        type: "Point",
        coordinates: [-99.1332, 19.4326],
      }),
      true,
    );
    expect(valid.getAttribute("data-geojson-map")).toBe("true");
    expect(valid.querySelector("svg circle")).not.toBeNull();
    expect(valid.querySelector('button[aria-label="Zoom in"]')).not.toBeNull();

    const invalid = renderGeoJsonMap("{not-json", false);
    expect(invalid.textContent).toContain("GeoJSON error:");
  });
});

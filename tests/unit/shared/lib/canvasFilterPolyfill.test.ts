import { describe, expect, it } from "vitest";
import {
  applyCanvasFiltersToPixels,
  parseCanvasFilters,
} from "@/shared/lib/canvasFilterPolyfill";

describe("parseCanvasFilters", () => {
  it("returns an empty list for none or blank values", () => {
    expect(parseCanvasFilters("")).toEqual([]);
    expect(parseCanvasFilters("none")).toEqual([]);
    expect(parseCanvasFilters("  NONE  ")).toEqual([]);
  });

  it("parses Excalidraw image and theme filters in order", () => {
    const ops = parseCanvasFilters("invert(100%) hue-rotate(180deg) saturate(1.25)");
    expect(ops).toHaveLength(3);
    expect(ops[0]).toEqual({ kind: "invert", amount: 1 });
    expect(ops[1]?.kind).toBe("hue-rotate");
    if (ops[1]?.kind === "hue-rotate") {
      expect(ops[1].radians).toBeCloseTo(Math.PI, 6);
    }
    expect(ops[2]).toEqual({ kind: "saturate", amount: 1.25 });

    const themeOps = parseCanvasFilters("invert(93%) hue-rotate(180deg)");
    expect(themeOps).toHaveLength(2);
    expect(themeOps[0]).toEqual({ kind: "invert", amount: 0.93 });
  });

  it("supports rad, turn, grad, and percentage saturation units", () => {
    const ops = parseCanvasFilters(
      "invert(0.5) hue-rotate(0.5turn) hue-rotate(1.5rad) saturate(150%)",
    );
    expect(ops).toHaveLength(4);
    expect(ops[0]).toEqual({ kind: "invert", amount: 0.5 });
    if (ops[1]?.kind === "hue-rotate") {
      expect(ops[1].radians).toBeCloseTo(Math.PI, 6);
    }
    if (ops[2]?.kind === "hue-rotate") {
      expect(ops[2].radians).toBeCloseTo(1.5, 6);
    }
    expect(ops[3]).toEqual({ kind: "saturate", amount: 1.5 });
  });
});

describe("applyCanvasFiltersToPixels", () => {
  it("inverts RGB channels while preserving alpha", () => {
    const data = new Uint8ClampedArray([
      0, 0, 0, 255,
      255, 255, 255, 128,
      20, 120, 220, 200,
    ]);
    applyCanvasFiltersToPixels(data, parseCanvasFilters("invert(100%)"));

    expect(Array.from(data)).toEqual([
      255, 255, 255, 255,
      0, 0, 0, 128,
      235, 135, 35, 200,
    ]);
  });

  it("round-trips neutral and colored pixels under double invert + hue-rotate(180deg)", () => {
    const ops = parseCanvasFilters("invert(100%) hue-rotate(180deg)");
    const data = new Uint8ClampedArray([
      200, 120, 120, 255,
      120, 120, 200, 255,
      230, 230, 230, 255,
    ]);

    applyCanvasFiltersToPixels(data, ops);
    applyCanvasFiltersToPixels(data, ops);

    // Non-clipping red stays strongly red-dominant and close to original.
    expect(data[0]).toBeGreaterThan(190);
    expect(data[1]).toBeLessThan(130);
    expect(data[2]).toBeLessThan(130);
    expect(data[3]).toBe(255);

    // Non-clipping blue stays strongly blue-dominant and close to original.
    expect(data[4]).toBeLessThan(130);
    expect(data[5]).toBeLessThan(130);
    expect(data[6]).toBeGreaterThan(190);
    expect(data[7]).toBe(255);

    // Grayscale round-trips accurately.
    expect(data[8]).toBeGreaterThan(225);
  });

  it("keeps Excalidraw IMAGE_INVERT_FILTER + THEME_FILTER positive rather than negative", () => {
    const data = new Uint8ClampedArray([
      255, 0, 0, 255,
      0, 0, 255, 255,
      245, 245, 245, 255,
      10, 10, 10, 255,
    ]);

    applyCanvasFiltersToPixels(
      data,
      parseCanvasFilters("invert(100%) hue-rotate(180deg) saturate(1.25)"),
    );
    applyCanvasFiltersToPixels(
      data,
      parseCanvasFilters("invert(93%) hue-rotate(180deg)"),
    );

    // Pure red stays clearly red-dominant (whereas without the polyfill it becomes cyan).
    expect((data[0] ?? 0) - (data[1] ?? 0)).toBeGreaterThan(90);
    expect((data[0] ?? 0) - (data[2] ?? 0)).toBeGreaterThan(90);

    // Pure blue stays clearly blue-dominant (whereas without the polyfill it becomes yellow).
    expect((data[6] ?? 0) - (data[4] ?? 0)).toBeGreaterThan(25);
    expect((data[6] ?? 0) - (data[5] ?? 0)).toBeGreaterThan(25);

    // Light remains much lighter than dark.
    expect(data[8]).toBeGreaterThan(200);
    expect(data[12]).toBeLessThan(40);
  });
});

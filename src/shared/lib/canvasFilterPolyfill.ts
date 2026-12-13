export type CanvasFilterOp =
  | { kind: "invert"; amount: number }
  | { kind: "hue-rotate"; radians: number }
  | { kind: "saturate"; amount: number };

const FILTER_FN_PATTERN = /([a-z-]+)\(([^)]*)\)/gi;
const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const ANGLE_PATTERN = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|rad|turn|grad)?$/i;

let polyfillInstalled = false;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parsePercentOrNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.endsWith("%")) {
    const num = Number(trimmed.slice(0, -1).trim());
    return Number.isFinite(num) ? num / 100 : null;
  }
  if (!NUMBER_PATTERN.test(trimmed)) {
    return null;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function parseAngleToRadians(raw: string): number | null {
  const match = ANGLE_PATTERN.exec(raw.trim());
  if (!match) {
    return null;
  }
  const match1 = match?.[1];
  const value = Number(match1);
  if (!Number.isFinite(value)) {
    return null;
  }
  const unit = (match[2] ?? "deg").toLowerCase();
  switch (unit) {
    case "rad":
      return value;
    case "turn":
      return value * Math.PI * 2;
    case "grad":
      return (value * Math.PI) / 200;
    case "deg":
    default:
      return (value * Math.PI) / 180;
  }
}

const EMPTY_OPS: CanvasFilterOp[] = [];
const PARSED_FILTER_CACHE = new Map<string, CanvasFilterOp[]>();

export function parseCanvasFilters(filter: string): CanvasFilterOp[] {
  if (filter === "none" || filter === "") {
    return EMPTY_OPS;
  }
  const cached = PARSED_FILTER_CACHE.get(filter);
  if (cached) {
    return cached;
  }

  const trimmed = filter.trim();
  if (!trimmed || trimmed.toLowerCase() === "none") {
    return EMPTY_OPS;
  }

  const ops: CanvasFilterOp[] = [];
  FILTER_FN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FILTER_FN_PATTERN.exec(trimmed)) !== null) {
    const name = (match[1] ?? "").toLowerCase();
    const arg = match[2] ?? "";
    if (name === "invert") {
      const parsed = arg.trim() === "" ? 1 : parsePercentOrNumber(arg);
      if (parsed !== null) {
        ops.push({ kind: "invert", amount: clamp(parsed, 0, 1) });
      }
    } else if (name === "hue-rotate") {
      const radians = arg.trim() === "" ? 0 : parseAngleToRadians(arg);
      if (radians !== null) {
        ops.push({ kind: "hue-rotate", radians });
      }
    } else if (name === "saturate") {
      const parsed = arg.trim() === "" ? 1 : parsePercentOrNumber(arg);
      if (parsed !== null) {
        ops.push({ kind: "saturate", amount: Math.max(0, parsed) });
      }
    }
  }
  if (PARSED_FILTER_CACHE.size >= 64) {
    PARSED_FILTER_CACHE.clear();
  }
  PARSED_FILTER_CACHE.set(filter, ops);
  return ops;
}

export function applyCanvasFiltersToPixels(
  data: Uint8ClampedArray,
  ops: readonly CanvasFilterOp[],
): void {
  if (ops.length === 0) {
    return;
  }

  // Compose all color operations into a single 3x4 affine matrix before looping over pixels.
  let m00 = 1, m01 = 0, m02 = 0, m03 = 0;
  let m10 = 0, m11 = 1, m12 = 0, m13 = 0;
  let m20 = 0, m21 = 0, m22 = 1, m23 = 0;

  const multiplyMatrix = (
    a00: number, a01: number, a02: number, a03: number,
    a10: number, a11: number, a12: number, a13: number,
    a20: number, a21: number, a22: number, a23: number,
  ) => {
    const n00 = a00 * m00 + a01 * m10 + a02 * m20;
    const n01 = a00 * m01 + a01 * m11 + a02 * m21;
    const n02 = a00 * m02 + a01 * m12 + a02 * m22;
    const n03 = a00 * m03 + a01 * m13 + a02 * m23 + a03;

    const n10 = a10 * m00 + a11 * m10 + a12 * m20;
    const n11 = a10 * m01 + a11 * m11 + a12 * m21;
    const n12 = a10 * m02 + a11 * m12 + a12 * m22;
    const n13 = a10 * m03 + a11 * m13 + a12 * m23 + a13;

    const n20 = a20 * m00 + a21 * m10 + a22 * m20;
    const n21 = a20 * m01 + a21 * m11 + a22 * m21;
    const n22 = a20 * m02 + a21 * m12 + a22 * m22;
    const n23 = a20 * m03 + a21 * m13 + a22 * m23 + a23;

    m00 = n00; m01 = n01; m02 = n02; m03 = n03;
    m10 = n10; m11 = n11; m12 = n12; m13 = n13;
    m20 = n20; m21 = n21; m22 = n22; m23 = n23;
  };

  for (const op of ops) {
    if (op.kind === "invert") {
      const s = 1 - 2 * op.amount;
      const o = 255 * op.amount;
      multiplyMatrix(
        s, 0, 0, o,
        0, s, 0, o,
        0, 0, s, o,
      );
    } else if (op.kind === "hue-rotate") {
      const cos = Math.cos(op.radians);
      const sin = Math.sin(op.radians);
      multiplyMatrix(
        0.213 + cos * 0.787 - sin * 0.213,
        0.715 - cos * 0.715 - sin * 0.715,
        0.072 - cos * 0.072 + sin * 0.928,
        0,
        0.213 - cos * 0.213 + sin * 0.143,
        0.715 + cos * 0.285 + sin * 0.14,
        0.072 - cos * 0.072 - sin * 0.283,
        0,
        0.213 - cos * 0.213 - sin * 0.787,
        0.715 - cos * 0.715 + sin * 0.715,
        0.072 + cos * 0.928 + sin * 0.072,
        0,
      );
    } else if (op.kind === "saturate") {
      const s = op.amount;
      multiplyMatrix(
        0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0,
        0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0,
        0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s, 0,
      );
    }
  }

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;

    data[i] = clamp(Math.round(m00 * r + m01 * g + m02 * b + m03), 0, 255);
    data[i + 1] = clamp(Math.round(m10 * r + m11 * g + m12 * b + m13), 0, 255);
    data[i + 2] = clamp(Math.round(m20 * r + m21 * g + m22 * b + m23), 0, 255);
  }
}

export function supportsNativeCanvasFilter(): boolean {
  if (typeof document === "undefined") {
    return true;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return true;
    }
    if (!("filter" in ctx)) {
      return false;
    }
    ctx.filter = "invert(100%)";
    if (ctx.filter !== "invert(100%)") {
      return false;
    }
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, 1, 1);
    const pixel = ctx.getImageData(0, 0, 1, 1).data;
    return (pixel[0] ?? 0) > 200;
  } catch {
    return false;
  }
}

function getSourceDimensions(source: CanvasImageSource): {
  width: number;
  height: number;
  cacheable: boolean;
} {
  if (typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement) {
    return {
      width: source.naturalWidth || source.width,
      height: source.naturalHeight || source.height,
      cacheable: source.complete,
    };
  }
  if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) {
    return {
      width: source.width,
      height: source.height,
      cacheable: true,
    };
  }
  if (typeof HTMLCanvasElement !== "undefined" && source instanceof HTMLCanvasElement) {
    return {
      width: source.width,
      height: source.height,
      cacheable: false,
    };
  }
  if (typeof OffscreenCanvas !== "undefined" && source instanceof OffscreenCanvas) {
    return {
      width: source.width,
      height: source.height,
      cacheable: false,
    };
  }
  if (typeof SVGImageElement !== "undefined" && source instanceof SVGImageElement) {
    return {
      width: source.width.baseVal.value,
      height: source.height.baseVal.value,
      cacheable: false,
    };
  }
  return { width: 0, height: 0, cacheable: false };
}

export function installCanvasFilterPolyfill(options?: { force?: boolean }): boolean {
  if (typeof CanvasRenderingContext2D === "undefined") {
    return false;
  }
  if (polyfillInstalled && !options?.force) {
    return true;
  }
  if (!options?.force && supportsNativeCanvasFilter()) {
    return false;
  }

  const proto = CanvasRenderingContext2D.prototype;
  const originalDrawImage = proto.drawImage;
  const originalSave = proto.save;
  const originalRestore = proto.restore;

  const FILTER_VALUE_SYM = Symbol("sourisboard-canvas-filter");
  const FILTER_STACK_SYM = Symbol("sourisboard-canvas-filter-stack");
  const filteredCache = new WeakMap<object, Map<string, HTMLCanvasElement>>();

  type PolyfilledContext = CanvasRenderingContext2D & {
    [FILTER_VALUE_SYM]?: string;
    [FILTER_STACK_SYM]?: string[];
  };

  const getFilter = (ctx: CanvasRenderingContext2D): string =>
    (ctx as PolyfilledContext)[FILTER_VALUE_SYM] ?? "none";

  Object.defineProperty(proto, "filter", {
    configurable: true,
    enumerable: true,
    get(this: CanvasRenderingContext2D): string {
      return getFilter(this);
    },
    set(this: CanvasRenderingContext2D, value: string): void {
      const normalized = typeof value === "string" ? value.trim() : "none";
      (this as PolyfilledContext)[FILTER_VALUE_SYM] = normalized || "none";
    },
  });

  proto.save = function save(this: CanvasRenderingContext2D): void {
    const pCtx = this as PolyfilledContext;
    let stack = pCtx[FILTER_STACK_SYM];
    if (!stack) {
      stack = [];
      pCtx[FILTER_STACK_SYM] = stack;
    }
    stack.push(pCtx[FILTER_VALUE_SYM] ?? "none");
    originalSave.call(this);
  };

  proto.restore = function restore(this: CanvasRenderingContext2D): void {
    const pCtx = this as PolyfilledContext;
    const previous = pCtx[FILTER_STACK_SYM]?.pop();
    if (previous !== undefined) {
      pCtx[FILTER_VALUE_SYM] = previous;
    }
    originalRestore.call(this);
  };

  proto.drawImage = function drawImage(
    this: CanvasRenderingContext2D,
    image: CanvasImageSource,
    ...rest: number[]
  ): void {
    const filterStr = getFilter(this);
    if (filterStr === "none") {
      (originalDrawImage as (...args: unknown[]) => void).call(this, image, ...rest);
      return;
    }
    const ops = parseCanvasFilters(filterStr);
    if (ops.length === 0) {
      (originalDrawImage as (...args: unknown[]) => void).call(this, image, ...rest);
      return;
    }

    const { width, height, cacheable } = getSourceDimensions(image);
    if (width <= 0 || height <= 0) {
      Reflect.apply(originalDrawImage, this, [image, ...rest]);
      return;
    }

    try {
      let filteredCanvas: HTMLCanvasElement | undefined;
      if (cacheable && typeof image === "object" && image !== null) {
        filteredCanvas = filteredCache.get(image)?.get(filterStr);
      }

      if (!filteredCanvas) {
        const offscreen = document.createElement("canvas");
        offscreen.width = width;
        offscreen.height = height;
        const offscreenCtx = offscreen.getContext("2d");
        if (!offscreenCtx) {
          Reflect.apply(originalDrawImage, this, [image, ...rest]);
          return;
        }
        Reflect.apply(originalDrawImage, offscreenCtx, [image, 0, 0, width, height]);
        const imageData = offscreenCtx.getImageData(0, 0, width, height);
        applyCanvasFiltersToPixels(imageData.data, ops);
        offscreenCtx.putImageData(imageData, 0, 0);
        filteredCanvas = offscreen;

        if (cacheable && typeof image === "object" && image !== null) {
          let cacheForSource = filteredCache.get(image);
          if (!cacheForSource) {
            cacheForSource = new Map<string, HTMLCanvasElement>();
            filteredCache.set(image, cacheForSource);
          }
          cacheForSource.set(filterStr, filteredCanvas);
        }
      }

      Reflect.apply(originalDrawImage, this, [filteredCanvas, ...rest]);
    } catch {
      Reflect.apply(originalDrawImage, this, [image, ...rest]);
    }
  } as typeof proto.drawImage;

  polyfillInstalled = true;
  return true;
}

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

export function parseCanvasFilters(filter: string): CanvasFilterOp[] {
  const trimmed = filter.trim();
  if (!trimmed || trimmed.toLowerCase() === "none") {
    return [];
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
  return ops;
}

export function applyCanvasFiltersToPixels(
  data: Uint8ClampedArray,
  ops: readonly CanvasFilterOp[],
): void {
  if (ops.length === 0) {
    return;
  }

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i] ?? 0;
    let g = data[i + 1] ?? 0;
    let b = data[i + 2] ?? 0;

    for (const op of ops) {
      if (op.kind === "invert") {
        const scale = 1 - 2 * op.amount;
        const offset = 255 * op.amount;
        r = scale * r + offset;
        g = scale * g + offset;
        b = scale * b + offset;
      } else if (op.kind === "hue-rotate") {
        const cos = Math.cos(op.radians);
        const sin = Math.sin(op.radians);
        const nr =
          (0.213 + cos * 0.787 - sin * 0.213) * r +
          (0.715 - cos * 0.715 - sin * 0.715) * g +
          (0.072 - cos * 0.072 + sin * 0.928) * b;
        const ng =
          (0.213 - cos * 0.213 + sin * 0.143) * r +
          (0.715 + cos * 0.285 + sin * 0.14) * g +
          (0.072 - cos * 0.072 - sin * 0.283) * b;
        const nb =
          (0.213 - cos * 0.213 - sin * 0.787) * r +
          (0.715 - cos * 0.715 + sin * 0.715) * g +
          (0.072 + cos * 0.928 + sin * 0.072) * b;
        r = nr;
        g = ng;
        b = nb;
      } else if (op.kind === "saturate") {
        const s = op.amount;
        const nr =
          (0.213 + 0.787 * s) * r +
          (0.715 - 0.715 * s) * g +
          (0.072 - 0.072 * s) * b;
        const ng =
          (0.213 - 0.213 * s) * r +
          (0.715 + 0.285 * s) * g +
          (0.072 - 0.072 * s) * b;
        const nb =
          (0.213 - 0.213 * s) * r +
          (0.715 - 0.715 * s) * g +
          (0.072 + 0.928 * s) * b;
        r = nr;
        g = ng;
        b = nb;
      }
    }

    data[i] = clamp(Math.round(r), 0, 255);
    data[i + 1] = clamp(Math.round(g), 0, 255);
    data[i + 2] = clamp(Math.round(b), 0, 255);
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

  const filterValues = new WeakMap<CanvasRenderingContext2D, string>();
  const filterStacks = new WeakMap<CanvasRenderingContext2D, string[]>();
  const filteredCache = new WeakMap<object, Map<string, HTMLCanvasElement>>();

  const getFilter = (ctx: CanvasRenderingContext2D): string =>
    filterValues.get(ctx) ?? "none";

  Object.defineProperty(proto, "filter", {
    configurable: true,
    enumerable: true,
    get(this: CanvasRenderingContext2D): string {
      return getFilter(this);
    },
    set(this: CanvasRenderingContext2D, value: string): void {
      const normalized = typeof value === "string" ? value.trim() : "none";
      filterValues.set(this, normalized || "none");
    },
  });

  proto.save = function save(this: CanvasRenderingContext2D): void {
    const stack = filterStacks.get(this) ?? [];
    stack.push(getFilter(this));
    filterStacks.set(this, stack);
    originalSave.call(this);
  };

  proto.restore = function restore(this: CanvasRenderingContext2D): void {
    const stack = filterStacks.get(this);
    const previous = stack?.pop();
    if (previous !== undefined) {
      filterValues.set(this, previous);
    }
    originalRestore.call(this);
  };

  proto.drawImage = function drawImage(
    this: CanvasRenderingContext2D,
    image: CanvasImageSource,
    ...rest: number[]
  ): void {
    const filterStr = getFilter(this);
    const ops = parseCanvasFilters(filterStr);
    if (ops.length === 0) {
      Reflect.apply(originalDrawImage, this, [image, ...rest]);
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

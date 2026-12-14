import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appendDrawingReference,
  parseDrawingReferences,
} from "@/features/notes/markdown/drawingReferences";

const invokeMock = vi.hoisted(() =>
  vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

type DrawingReferenceAsyncExports = {
  parseDrawingReferencesAsync?: (markdown: string) => Promise<string[]>;
  appendDrawingReferenceAsync?: (
    markdown: string,
    path: string,
  ) => Promise<string>;
};

async function loadDrawingReferencesModule(): Promise<DrawingReferenceAsyncExports> {
  return (await import(
    "@/features/notes/markdown/drawingReferences"
  )) as unknown as DrawingReferenceAsyncExports;
}

function enterTauri(): void {
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
}

function leaveTauri(): void {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
}

const markdown = [
  "# Board",
  "",
  "```excalidraw",
  "drawings/sketch.excalidraw",
  "```",
  "",
].join("\n");

const references = ["drawings/sketch.excalidraw"];

beforeEach(() => {
  leaveTauri();
  vi.resetModules();
  invokeMock.mockReset();
});

afterEach(() => {
  leaveTauri();
  vi.restoreAllMocks();
});

describe("parseDrawingReferencesAsync", () => {
  it("invokes parse_drawing_references with the markdown payload in Tauri", async () => {
    enterTauri();
    const { parseDrawingReferencesAsync } = await loadDrawingReferencesModule();

    expect(typeof parseDrawingReferencesAsync).toBe("function");

    invokeMock.mockResolvedValueOnce(references);

    const result = await parseDrawingReferencesAsync!(markdown);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("parse_drawing_references", {
      markdown,
    });
    expect(result).toEqual(references);
  });

  it("uses the synchronous parser outside Tauri without invoking IPC", async () => {
    const { parseDrawingReferencesAsync } = await loadDrawingReferencesModule();

    const result = await parseDrawingReferencesAsync!(markdown);

    expect(invokeMock).not.toHaveBeenCalled();
    expect(result).toEqual(parseDrawingReferences(markdown));
  });

  it("propagates backend failures while running in Tauri", async () => {
    enterTauri();
    const { parseDrawingReferencesAsync } = await loadDrawingReferencesModule();

    invokeMock.mockRejectedValueOnce(new Error("parse_failed"));

    await expect(parseDrawingReferencesAsync!(markdown)).rejects.toThrow(
      "parse_failed",
    );
  });
});

describe("appendDrawingReferenceAsync", () => {
  it("invokes append_drawing_reference with the markdown and path payload in Tauri", async () => {
    enterTauri();
    const { appendDrawingReferenceAsync } = await loadDrawingReferencesModule();

    expect(typeof appendDrawingReferenceAsync).toBe("function");

    const updated = `${markdown}\n\`\`\`excalidraw\nnew.excalidraw\n\`\`\`\n`;
    invokeMock.mockResolvedValueOnce(updated);

    const result = await appendDrawingReferenceAsync!(markdown, "new.excalidraw");

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("append_drawing_reference", {
      markdown,
      path: "new.excalidraw",
    });
    expect(result).toBe(updated);
  });

  it("uses the synchronous append helper outside Tauri without invoking IPC", async () => {
    const { appendDrawingReferenceAsync } = await loadDrawingReferencesModule();

    const result = await appendDrawingReferenceAsync!(markdown, "new.excalidraw");

    expect(invokeMock).not.toHaveBeenCalled();
    expect(result).toBe(appendDrawingReference(markdown, "new.excalidraw"));
  });
});

describe("synchronous drawing reference helpers", () => {
  it("parses and formats excalidraw fences", () => {
    expect(parseDrawingReferences(markdown)).toEqual(references);
    expect(appendDrawingReference("", "drawings/new.excalidraw")).toBe(
      "```excalidraw\ndrawings/new.excalidraw\n```\n",
    );
  });
});

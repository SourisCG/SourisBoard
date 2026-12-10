import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  MAX_ASSET_BYTES,
  MAX_SCENE_ELEMENTS,
  consumeRemoteApplyRate,
  createRemoteApplyRateState,
  enforceSceneLimits,
  isValidAsset,
  isValidSceneElement,
  measureElementBytes,
  sanitizeYElements,
} from "./excalidraw";
import { bindExcalidraw } from "./excalidraw";
import { createCollabDoc } from "./session";

function fakeAwareness() {
  return {
    clientID: 1,
    getStates: () => new Map(),
    setLocalStateField: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    getLocalState: () => ({}),
  };
}

function fakeApi() {
  return {
    getSceneElements: vi.fn(() => []),
    getAppState: vi.fn(() => ({})),
    getFiles: vi.fn(() => ({})),
    updateScene: vi.fn(),
    addFiles: vi.fn(),
    onChange: vi.fn(() => vi.fn()),
  };
}

function element(id: string, version = 1) {
  return {
    id,
    type: "rectangle",
    version,
    versionNonce: 1,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
  };
}

function asset(id: string, dataURL: string, mimeType = "image/png") {
  return {
    id,
    mimeType,
    dataURL,
    created: 1,
  };
}

const tinyPng = "data:image/png;base64,iVBORw0KGgo=";

describe("scene limit validation", () => {
  it("accepts valid elements and rejects malformed ids", () => {
    expect(isValidSceneElement(element("element-1"))).toBe(true);
    expect(isValidSceneElement({ id: "" })).toBe(false);
    expect(isValidSceneElement({ id: "x".repeat(500) })).toBe(false);
    expect(isValidSceneElement({ id: 7 })).toBe(false);
    expect(isValidSceneElement(null)).toBe(false);
  });

  it("only accepts allowlisted base64 image data URLs within the byte limit", () => {
    expect(isValidAsset(asset("a", tinyPng))).toBe(true);
    expect(isValidAsset(asset("a", "data:image/gif;base64,R0lGOD", "image/gif"))).toBe(
      true,
    );
    expect(isValidAsset(asset("a", "data:text/html;base64,PHNjcmlwdD4="))).toBe(false);
    expect(isValidAsset(asset("a", "javascript:alert(1)"))).toBe(false);
    expect(isValidAsset(asset("a", "https://example.com/a.png"))).toBe(false);
    expect(isValidAsset(asset("a", `data:image/png;base64,${"A".repeat(32)}`), 8)).toBe(
      false,
    );
    expect(
      isValidAsset(asset("a", `data:image/png;base64,${"A".repeat(MAX_ASSET_BYTES)}`)),
    ).toBe(false);
  });

  it("drops malformed elements, duplicate-id floods, and byte overflows", () => {
    const doc = createCollabDoc();
    const yElements = doc.getArray<Y.Map<unknown>>("elements");
    doc.transact(() => {
      yElements.push([
        new Y.Map<unknown>([["el", element("dup", 1)]]),
        new Y.Map<unknown>([["el", { nope: true }]]),
        new Y.Map<unknown>([["el", element("dup", 2)]]),
        new Y.Map<unknown>([["el", element("third", 1)]]),
        new Y.Map<unknown>([["el", element("fourth", 1)]]),
      ]);
    });

    sanitizeYElements(yElements, doc, "test", 2, 100_000);

    expect(yElements.length).toBe(2);
    const ids = yElements.toArray().map((map) => {
      const value = map.get("el") as { id: string };
      return value.id;
    });
    expect(ids).toEqual(["dup", "third"]);
    expect((yElements.get(0)?.get("el") as { version: number }).version).toBe(2);

    const tightDoc = createCollabDoc();
    const tight = tightDoc.getArray<Y.Map<unknown>>("elements");
    tightDoc.transact(() => {
      tight.push([
        new Y.Map<unknown>([["el", { ...element("big"), padding: "x".repeat(500) }]]),
      ]);
    });
    sanitizeYElements(tight, tightDoc, "test", 10, 100);
    expect(tight.length).toBe(0);
  });

  it("enforces element and asset limits in one retained scene", () => {
    const doc = createCollabDoc();
    const yElements = doc.getArray<Y.Map<unknown>>("elements");
    const yAssets = doc.getMap<unknown>("assets");
    doc.transact(() => {
      for (let index = 0; index < MAX_SCENE_ELEMENTS + 3; index += 1) {
        yElements.push([
          new Y.Map<unknown>([
            ["el", { ...element(`element-${index}`), padding: "x".repeat(32) }],
          ]),
        ]);
      }
      yAssets.set("invalid", asset("invalid", "data:text/html;base64,PHNjcmlwdD4="));
    });

    enforceSceneLimits(yElements, yAssets, doc, "test");

    expect(yElements.length).toBeLessThanOrEqual(MAX_SCENE_ELEMENTS);
    expect(yAssets.has("invalid")).toBe(false);
    expect(
      yElements.toArray().reduce((total, map) => {
        return total + measureElementBytes(map.get("el"));
      }, 0),
    ).toBeLessThanOrEqual(16 * 1024 * 1024);
  });
});

describe("remote scene abuse handling", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ignores oversized remote element and asset updates", () => {
    const doc = createCollabDoc();
    const yElements = doc.getArray<Y.Map<unknown>>("elements");
    const yAssets = doc.getMap<unknown>("assets");
    const api = fakeApi();
    const binding = bindExcalidraw(api as never, doc, fakeAwareness() as never, {
      name: "Alice",
    });

    api.updateScene.mockClear();
    api.addFiles.mockClear();

    doc.transact(() => {
      for (let index = 0; index < MAX_SCENE_ELEMENTS + 1; index += 1) {
        yElements.push([new Y.Map<unknown>([["el", element(`element-${index}`)]])]);
      }
    }, "remote");

    expect(api.updateScene).not.toHaveBeenCalled();
    expect(yElements.length).toBeLessThanOrEqual(MAX_SCENE_ELEMENTS);

    doc.transact(() => {
      yAssets.set("bad", asset("bad", "data:text/html;base64,PHNjcmlwdD4="));
      yAssets.set(
        "huge",
        asset("huge", `data:image/png;base64,${"A".repeat(MAX_ASSET_BYTES + 4)}`),
      );
    }, "remote");

    expect(api.addFiles).not.toHaveBeenCalled();
    expect(yAssets.has("bad")).toBe(false);
    expect(yAssets.has("huge")).toBe(false);

    binding.destroy();
    doc.destroy();
  });

  it("collapses duplicate-id floods from remote peers", () => {
    const doc = createCollabDoc();
    const yElements = doc.getArray<Y.Map<unknown>>("elements");
    const api = fakeApi();
    const binding = bindExcalidraw(api as never, doc, fakeAwareness() as never, {
      name: "Alice",
    });

    api.updateScene.mockClear();

    doc.transact(() => {
      for (let index = 0; index < MAX_SCENE_ELEMENTS * 2; index += 1) {
        yElements.push([new Y.Map<unknown>([["el", element("same-id", index + 1)]])]);
      }
    }, "remote");

    expect(api.updateScene).not.toHaveBeenCalled();
    expect(yElements.length).toBe(1);

    binding.destroy();
    doc.destroy();
  });
});

describe("remote apply rate limiting", () => {
  it("allows a bounded number of applications per window", () => {
    let state = createRemoteApplyRateState(1_000);
    for (let index = 0; index < 3; index += 1) {
      const result = consumeRemoteApplyRate(state, 1_000, 3, 1_000);
      expect(result.allowed).toBe(true);
      state = result.state;
    }
    expect(consumeRemoteApplyRate(state, 1_000, 3, 1_000).allowed).toBe(false);
    expect(consumeRemoteApplyRate(state, 2_001, 3, 1_000).allowed).toBe(true);
  });
});

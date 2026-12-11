import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import {
  MAX_ASSET_BYTES,
  MAX_SCENE_BYTES,
  MAX_SCENE_ELEMENTS,
  bindExcalidraw,
  consumeRemoteApplyRate,
  createRemoteApplyRateState,
  isValidAsset,
  isValidSceneElement,
  measureElementBytes,
} from "./excalidraw";
import { createCollabDoc } from "./session";

interface TestElement {
  id: string;
  type: string;
  version: number;
  versionNonce: number;
  x: number;
  y: number;
  width: number;
  height: number;
  index: string;
  isDeleted?: boolean;
  points?: number[][];
  [key: string]: unknown;
}

type RawElement = Record<string, unknown>;

type ChangeHandler = (
  elements: readonly TestElement[],
  appState: Record<string, unknown>,
  files: Record<string, unknown>,
) => void;

interface MockSceneUpdate {
  elements?: readonly TestElement[];
  appState?: Record<string, unknown>;
  files?: Record<string, unknown>;
  collaborators?: unknown;
  captureUpdate?: unknown;
}

interface MockApiOptions {
  echoOnUpdateScene?: boolean;
}

function createMockApi(
  initialElements: readonly TestElement[] = [],
  initialAppState: Record<string, unknown> = {},
  options: MockApiOptions = {},
) {
  let all = [...initialElements];
  let appState = { ...initialAppState };
  let files: Record<string, unknown> = {};
  const handlers = new Set<ChangeHandler>();

  const notify = () => {
    const visible = all.filter((item) => !item.isDeleted);
    for (const handler of [...handlers]) {
      handler(visible, appState, files);
    }
  };

  return {
    getSceneElements: vi.fn(() => all.filter((item) => !item.isDeleted)),
    getSceneElementsIncludingDeleted: vi.fn(() => [...all]),
    getAppState: vi.fn(() => appState),
    getFiles: vi.fn(() => files),
    addFiles: vi.fn((added: readonly { id: string }[]) => {
      for (const file of added) {
        files[file.id] = file;
      }
    }),
    updateScene: vi.fn((scene: MockSceneUpdate) => {
      if (scene.elements) {
        all = [...scene.elements];
      }
      if (scene.files) {
        files = { ...files, ...scene.files };
      }
      if (scene.appState) {
        appState = { ...appState, ...scene.appState };
      }
      // Excalidraw can notify onChange synchronously from inside updateScene.
      // Tests that care about echo suppression opt in to this adversarial mode.
      if (options.echoOnUpdateScene) {
        notify();
      }
    }),
    onChange: vi.fn((handler: ChangeHandler) => {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    }),
    setLocalScene(
      next: readonly TestElement[],
      nextState: Record<string, unknown> = {},
    ) {
      all = [...next];
      appState = { ...appState, ...nextState };
      notify();
    },
    notifyChange() {
      notify();
    },
    setAppStateFields(nextState: Record<string, unknown>) {
      appState = { ...appState, ...nextState };
    },
  };
}

function sceneElement(id: string, overrides: Partial<TestElement> = {}): TestElement {
  return {
    id,
    type: "rectangle",
    version: 1,
    versionNonce: 1,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    index: "a0",
    ...overrides,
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

const cleanupFns: Array<() => void> = [];

function registerCleanup(fn: () => void): void {
  cleanupFns.push(fn);
}

function createTrackedDoc(): Y.Doc {
  const doc = new Y.Doc();
  registerCleanup(() => doc.destroy());
  return doc;
}

function createTrackedAwareness(doc: Y.Doc): Awareness {
  const awareness = new Awareness(doc);
  registerCleanup(() => awareness.destroy());
  return awareness;
}

function setupPeer(
  doc: Y.Doc,
  elements: readonly TestElement[] = [],
  appState: Record<string, unknown> = {},
  options: MockApiOptions = {},
) {
  const api = createMockApi(elements, appState, options);
  const awareness = new Awareness(doc);
  const binding = bindExcalidraw(api as never, doc, awareness as never, {
    name: "Peer",
  });
  registerCleanup(() => {
    binding.destroy();
    awareness.destroy();
  });
  return { api, awareness, binding };
}

function elementsContainer(doc: Y.Doc): Y.Array<Y.Map<unknown>> | Y.Map<unknown> {
  const share = (doc as unknown as { share?: Map<string, unknown> }).share;
  const container = share?.get("elements");
  if (container instanceof Y.Array || container instanceof Y.Map) {
    return container;
  }
  throw new Error("elements container is not initialized");
}

function elementFactory(
  container: Y.Array<Y.Map<unknown>> | Y.Map<unknown>,
): (value: RawElement) => unknown {
  if (container instanceof Y.Array) {
    return (value) => new Y.Map<unknown>([["el", value]]);
  }
  const first = container.values().next().value;
  if (first instanceof Y.Map) {
    return (value) => new Y.Map<unknown>([["el", value]]);
  }
  return (value) => value;
}

/**
 * Writes raw (possibly hostile) elements straight into the shared document,
 * mimicking a peer that bypasses the bindExcalidraw sanitizers. The adapter
 * supports both a Y.Array of { el } records and a Y.Map keyed by element id so
 * the test suite is not coupled to the storage layout.
 */
function writeRawElements(
  doc: Y.Doc,
  elements: readonly RawElement[],
  origin: unknown = "remote",
): void {
  const container = elementsContainer(doc);
  const make = elementFactory(container);
  doc.transact(() => {
    if (container instanceof Y.Array) {
      container.push(elements.map((value) => make(value) as Y.Map<unknown>));
      return;
    }
    elements.forEach((value, index) => {
      const id = typeof value.id === "string" ? value.id : `invalid-${index}`;
      container.set(id, make(value));
    });
  }, origin);
}

function readRawElements(doc: Y.Doc): RawElement[] {
  const container = elementsContainer(doc);
  const values: unknown[] =
    container instanceof Y.Array ? container.toArray() : Array.from(container.values());
  return values
    .map((value) => {
      if (value instanceof Y.Map) {
        return value.get("el");
      }
      return value;
    })
    .filter((value): value is RawElement => {
      return typeof value === "object" && value !== null && !Array.isArray(value);
    });
}

function createDocPair() {
  const a = new Y.Doc();
  const b = new Y.Doc();
  let live = true;
  const pendingForA: Uint8Array[] = [];
  const pendingForB: Uint8Array[] = [];

  const handleA = (update: Uint8Array, origin: unknown) => {
    if (origin === b) {
      return;
    }
    if (live) {
      Y.applyUpdate(b, update, a);
    } else {
      pendingForB.push(update);
    }
  };
  const handleB = (update: Uint8Array, origin: unknown) => {
    if (origin === a) {
      return;
    }
    if (live) {
      Y.applyUpdate(a, update, b);
    } else {
      pendingForA.push(update);
    }
  };

  a.on("update", handleA);
  b.on("update", handleB);

  const flushPending = () => {
    const forB = pendingForB.splice(0);
    const forA = pendingForA.splice(0);
    for (const update of forB) {
      Y.applyUpdate(b, update, a);
    }
    for (const update of forA) {
      Y.applyUpdate(a, update, b);
    }
  };

  registerCleanup(() => {
    a.off("update", handleA);
    b.off("update", handleB);
    a.destroy();
    b.destroy();
  });

  return {
    a,
    b,
    pause() {
      live = false;
      pendingForA.length = 0;
      pendingForB.length = 0;
    },
    resume() {
      live = true;
      flushPending();
    },
  };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 2_000,
): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error("waitForCondition timeout");
    }
    await sleep(10);
  }
}

afterEach(() => {
  for (const fn of cleanupFns.splice(0).reverse()) {
    try {
      fn();
    } catch {}
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
});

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

  it("drops malformed elements and collapses duplicate ids from a remote peer", () => {
    const doc = createTrackedDoc();
    setupPeer(doc, [sceneElement("base")]);

    writeRawElements(doc, [
      element("dup", 1),
      { nope: true },
      element("dup", 2),
      element("third", 1),
      element("fourth", 1),
    ]);

    const stored = readRawElements(doc);
    expect(stored.map((item) => item.id).sort()).toEqual([
      "base",
      "dup",
      "fourth",
      "third",
    ]);
    const duplicate = stored.find((item) => item.id === "dup");
    expect(duplicate?.version).toBe(2);
  });

  it("enforces element and asset limits in one retained scene", () => {
    const doc = createTrackedDoc();
    setupPeer(doc, [sceneElement("base")]);

    writeRawElements(
      doc,
      Array.from({ length: MAX_SCENE_ELEMENTS + 3 }, (_, index) => ({
        ...element(`element-${index}`),
        padding: "x".repeat(32),
      })),
    );

    const yAssets = doc.getMap<unknown>("assets");
    doc.transact(() => {
      yAssets.set("invalid", asset("invalid", "data:text/html;base64,PHNjcmlwdD4="));
    }, "remote");

    const retained = readRawElements(doc);
    expect(retained.length).toBeLessThanOrEqual(MAX_SCENE_ELEMENTS);
    expect(yAssets.has("invalid")).toBe(false);
    expect(
      retained.reduce((total, item) => total + measureElementBytes(item), 0),
    ).toBeLessThanOrEqual(MAX_SCENE_BYTES);
  });
});

describe("remote scene abuse handling", () => {
  it("ignores oversized remote element and asset updates", () => {
    const doc = createTrackedDoc();
    const peer = setupPeer(doc, [sceneElement("base")]);

    peer.api.updateScene.mockClear();
    peer.api.addFiles.mockClear();

    writeRawElements(
      doc,
      Array.from({ length: MAX_SCENE_ELEMENTS + 1 }, (_, index) =>
        element(`element-${index}`),
      ),
    );

    expect(peer.api.updateScene).not.toHaveBeenCalled();
    expect(readRawElements(doc).length).toBeLessThanOrEqual(MAX_SCENE_ELEMENTS);

    const yAssets = doc.getMap<unknown>("assets");
    doc.transact(() => {
      yAssets.set("bad", asset("bad", "data:text/html;base64,PHNjcmlwdD4="));
      yAssets.set(
        "huge",
        asset("huge", `data:image/png;base64,${"A".repeat(MAX_ASSET_BYTES + 4)}`),
      );
    }, "remote");

    expect(peer.api.addFiles).not.toHaveBeenCalled();
    expect(yAssets.has("bad")).toBe(false);
    expect(yAssets.has("huge")).toBe(false);
  });

  it("collapses duplicate-id floods from remote peers", () => {
    const doc = createTrackedDoc();
    const peer = setupPeer(doc, [sceneElement("base")]);

    peer.api.updateScene.mockClear();

    writeRawElements(
      doc,
      Array.from({ length: MAX_SCENE_ELEMENTS * 2 }, (_, index) =>
        element("same-id", index + 1),
      ),
    );

    expect(peer.api.updateScene).not.toHaveBeenCalled();
    const flooded = readRawElements(doc).filter((item) => item.id === "same-id");
    expect(flooded).toHaveLength(1);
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

describe("two-peer scene synchronization", () => {
  it("converges concurrent freedraw strokes and reordered elements", async () => {
    const pair = createDocPair();
    const base = sceneElement("base", { index: "a0", version: 1 });
    const peerA = setupPeer(pair.a, [base]);
    const peerB = setupPeer(pair.b, [base]);
    await sleep(20);

    pair.pause();

    const strokeA = sceneElement("stroke-a", {
      type: "freedraw",
      index: "a1",
      version: 2,
      points: [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
    });
    const strokeB = sceneElement("stroke-b", {
      type: "freedraw",
      index: "a2",
      version: 2,
      points: [
        [0, 0],
        [3, 3],
      ],
    });
    peerA.api.setLocalScene([
      ...peerA.api.getSceneElementsIncludingDeleted(),
      strokeA,
      strokeB,
    ]);

    const movedBase = sceneElement("base", {
      index: "a3",
      version: 3,
      x: 50,
      y: 60,
    });
    const strokeC = sceneElement("stroke-c", {
      type: "freedraw",
      index: "a4",
      version: 2,
    });
    peerB.api.setLocalScene([
      movedBase,
      ...peerB.api
        .getSceneElementsIncludingDeleted()
        .filter((item) => item.id !== "base"),
      strokeC,
    ]);

    pair.resume();
    await sleep(100);

    const shape = (elements: readonly TestElement[]) =>
      elements.map((item) => ({
        id: item.id,
        index: item.index,
        version: item.version,
        x: item.x,
        y: item.y,
        points: item.points,
      }));

    const aElements = peerA.api.getSceneElements();
    const bElements = peerB.api.getSceneElements();

    expect(shape(aElements)).toEqual(shape(bElements));
    expect(aElements.map((item) => item.id)).toEqual([
      "stroke-a",
      "stroke-b",
      "base",
      "stroke-c",
    ]);
    const indexes = aElements.map((item) => item.index);
    expect(indexes).toEqual([...indexes].sort());
    expect(new Set(aElements.map((item) => item.id)).size).toBe(aElements.length);
  });

  it("propagates isDeleted tombstones and never resurrects deleted elements", async () => {
    const pair = createDocPair();
    const base = sceneElement("base", { index: "a0", version: 1 });
    const peerA = setupPeer(pair.a, [base]);
    const peerB = setupPeer(pair.b, [base]);
    await sleep(20);

    peerA.api.setLocalScene([
      { ...base, isDeleted: true, version: 2, versionNonce: 2 },
    ]);

    await waitForCondition(() => {
      return peerB.api
        .getSceneElementsIncludingDeleted()
        .some((item) => item.id === "base" && item.isDeleted === true);
    });
    expect(peerB.api.getSceneElements().some((item) => item.id === "base")).toBe(false);

    const extra = sceneElement("extra", { index: "a1", version: 1 });
    peerB.api.setLocalScene([...peerB.api.getSceneElementsIncludingDeleted(), extra]);

    await waitForCondition(() => {
      return peerB.api.getSceneElements().some((item) => item.id === "extra");
    });

    const tombstone = peerB.api
      .getSceneElementsIncludingDeleted()
      .find((item) => item.id === "base");
    expect(tombstone?.isDeleted).toBe(true);
    expect(peerB.api.getSceneElements().some((item) => item.id === "base")).toBe(false);

    await waitForCondition(() => {
      return peerA.api
        .getSceneElementsIncludingDeleted()
        .some((item) => item.id === "base" && item.isDeleted === true);
    });
    expect(peerA.api.getSceneElements().some((item) => item.id === "base")).toBe(false);
  });
});

describe("in-place element mutation convergence", () => {
  it("syncs in-place mutated Excalidraw elements across peers (freedraw/drag/delete)", async () => {
    vi.useFakeTimers();
    const pair = createDocPair();
    const mutable: TestElement = {
      id: "mut-1",
      type: "freedraw",
      version: 1,
      versionNonce: 100,
      isDeleted: false,
      points: [[0, 0]],
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      index: "a0",
    };

    const peerA = setupPeer(pair.a, [mutable]);
    const peerB = setupPeer(pair.b, []);
    await vi.advanceTimersByTimeAsync(50);

    const initial = peerB.api
      .getSceneElementsIncludingDeleted()
      .find((item) => item.id === "mut-1");
    expect(initial?.version).toBe(1);

    mutable.points!.push([10, 20]);
    mutable.version = 2;
    mutable.versionNonce = 222;
    peerA.api.notifyChange();
    await vi.advanceTimersByTimeAsync(100);

    const dragged = peerB.api
      .getSceneElementsIncludingDeleted()
      .find((item) => item.id === "mut-1");
    expect(dragged?.version).toBe(2);
    expect(dragged?.points).toEqual([
      [0, 0],
      [10, 20],
    ]);

    mutable.isDeleted = true;
    mutable.version = 3;
    mutable.versionNonce = 333;
    peerA.api.notifyChange();
    await vi.advanceTimersByTimeAsync(100);

    const deleted = peerB.api
      .getSceneElementsIncludingDeleted()
      .find((item) => item.id === "mut-1");
    expect(deleted?.isDeleted).toBe(true);
    expect(deleted?.version).toBe(3);
  });

  it("uses consistent lower-versionNonce tie-breaker", async () => {
    vi.useFakeTimers();
    const pair = createDocPair();
    pair.a.clientID = 1;
    pair.b.clientID = 2;

    const base = sceneElement("tie", { index: "a0", version: 1, versionNonce: 1 });
    const peerA = setupPeer(pair.a, [base]);
    const peerB = setupPeer(pair.b, [base]);
    await vi.advanceTimersByTimeAsync(50);

    pair.pause();
    peerA.api.setLocalScene([
      sceneElement("tie", { index: "a0", version: 5, versionNonce: 10 }),
    ]);
    peerB.api.setLocalScene([
      sceneElement("tie", { index: "a0", version: 5, versionNonce: 99 }),
    ]);
    await vi.advanceTimersByTimeAsync(50);
    pair.resume();
    await vi.advanceTimersByTimeAsync(200);

    const a = peerA.api
      .getSceneElementsIncludingDeleted()
      .find((item) => item.id === "tie");
    const b = peerB.api
      .getSceneElementsIncludingDeleted()
      .find((item) => item.id === "tie");

    expect(a?.version).toBe(5);
    expect(b?.version).toBe(5);
    expect(a?.versionNonce).toBe(10);
    expect(b?.versionNonce).toBe(10);
  });
});

describe("echo suppression", () => {
  it("does not write back to the Y.Doc when a remote scene update fires onChange", async () => {
    const pair = createDocPair();
    const base = sceneElement("base", { index: "a0", version: 1 });
    const peerA = setupPeer(pair.a, [base]);
    setupPeer(pair.b, [base], {}, { echoOnUpdateScene: true });
    await sleep(50);

    const transact = vi.spyOn(pair.b, "transact");

    peerA.api.setLocalScene([{ ...base, version: 2, x: 10 }]);
    await sleep(50);

    expect(transact).not.toHaveBeenCalled();
  });

  it("does not write back to the Y.Doc when a remote awareness update fires onChange", () => {
    const doc = createTrackedDoc();
    const peer = setupPeer(
      doc,
      [sceneElement("base")],
      {},
      {
        echoOnUpdateScene: true,
      },
    );
    const remoteDoc = createTrackedDoc();
    const remoteAwareness = createTrackedAwareness(remoteDoc);
    remoteAwareness.setLocalStateField("user", { name: "Remote" });

    const transact = vi.spyOn(doc, "transact");
    const update = encodeAwarenessUpdate(remoteAwareness, [remoteAwareness.clientID]);
    applyAwarenessUpdate(peer.awareness, update, "remote");

    expect(transact).not.toHaveBeenCalled();
  });
});

describe("active local edit protection", () => {
  it.each([
    "editingElement",
    "editingTextElement",
    "resizingElement",
    "draggingElement",
    "newElement",
  ])(
    "keeps an element being locally %s when a remote update arrives",
    async (field) => {
      const pair = createDocPair();
      const local = sceneElement("element", {
        index: "a0",
        version: 1,
        x: 0,
        y: 0,
      });
      const peerA = setupPeer(pair.a, [local]);
      const peerB = setupPeer(pair.b, [local], { [field]: { id: "element" } });
      await sleep(20);

      peerB.api.setAppStateFields({ [field]: { id: "element" } });

      peerA.api.setLocalScene([
        { ...local, version: 50, versionNonce: 99, x: 999, y: 999 },
      ]);
      await sleep(50);

      const element = peerB.api
        .getSceneElements()
        .find((item) => item.id === "element");
      expect(element?.version).toBe(1);
      expect(element?.x).toBe(0);
    },
  );
});

describe("burst coalescing", () => {
  it("coalesces 100 rapid pointer moves without losing the final awareness state", async () => {
    const doc = createTrackedDoc();
    const peer = setupPeer(doc, [sceneElement("base")]);

    let updateCount = 0;
    const onChange = () => {
      updateCount += 1;
    };
    peer.awareness.on("update", onChange);

    for (let index = 0; index < 100; index += 1) {
      peer.binding.onPointerUpdate({
        pointer: { x: index, y: index * 2, tool: "pointer" },
        button: index % 2 === 0 ? "down" : "up",
      });
    }
    await sleep(100);

    expect(updateCount).toBeLessThan(100);
    expect(peer.awareness.getLocalState()?.pointer).toMatchObject({
      x: 99,
      y: 198,
      tool: "pointer",
    });
    expect(peer.awareness.getLocalState()?.button).toBe("up");

    peer.awareness.off("update", onChange);
  });

  it("coalesces 60 rapid scene changes while converging to the final element", async () => {
    const pair = createDocPair();
    const peerA = setupPeer(pair.a, [
      sceneElement("element", { index: "a0", version: 1 }),
    ]);
    const peerB = setupPeer(pair.b, []);
    await sleep(20);

    let updateCount = 0;
    const onUpdate = () => {
      updateCount += 1;
    };
    pair.a.on("update", onUpdate);

    for (let index = 1; index <= 60; index += 1) {
      const [current] = peerA.api.getSceneElementsIncludingDeleted();
      if (!current) {
        throw new Error("missing base element");
      }
      peerA.api.setLocalScene([{ ...current, version: index + 1, x: index }]);
    }

    await sleep(500);

    pair.a.off("update", onUpdate);
    expect(updateCount).toBeLessThan(60);

    await waitForCondition(() => {
      const final = peerB.api.getSceneElements().find((item) => item.id === "element");
      return final?.version === 61 && final?.x === 60;
    });
  });
});

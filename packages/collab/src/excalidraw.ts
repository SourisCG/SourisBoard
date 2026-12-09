import type {
  AppState,
  BinaryFileData,
  Collaborator,
  ExcalidrawImperativeAPI,
  SocketId,
} from "@excalidraw/excalidraw/types";
import type {
  ExcalidrawElement,
  OrderedExcalidrawElement,
} from "@excalidraw/excalidraw/element/types";
import * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import { setLocalCollabUser, type CollabUser } from "./presence";

const ELEMENTS_KEY = "elements";
const ASSETS_KEY = "assets";
const LOCAL_ORIGIN = Symbol("sourisboard-collab-local");
const CAPTURE_NEVER = "NEVER" as const;

type ElementRecord = Record<string, unknown>;
type SceneElements = readonly OrderedExcalidrawElement[];

export interface PointerUpdatePayload {
  pointer: {
    x: number;
    y: number;
    tool: "pointer" | "laser";
  };
  button: "down" | "up";
}

export interface ExcalidrawCollaborationBinding {
  readonly collaborators: Map<SocketId, Collaborator>;
  readonly onPointerUpdate: (payload: PointerUpdatePayload) => void;
  readonly followUser: (socketId: string, username?: string) => void;
  readonly unfollowUser: () => void;
  readonly destroy: () => void;
}

function isRecord(value: unknown): value is ElementRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function elementIndex(element: OrderedExcalidrawElement): string {
  const value = (element as unknown as ElementRecord).index;
  return typeof value === "string" ? value : "";
}

function isLocallyEdited(appState: AppState, local: OrderedExcalidrawElement): boolean {
  const state = appState as unknown as {
    editingTextElement?: { id?: string } | null;
    resizingElement?: { id?: string } | null;
    newElement?: { id?: string } | null;
  };
  return (
    local.id === state.editingTextElement?.id ||
    local.id === state.resizingElement?.id ||
    local.id === state.newElement?.id
  );
}

function reconcileSceneElements(
  localElements: readonly OrderedExcalidrawElement[],
  remoteElements: readonly OrderedExcalidrawElement[],
  appState: AppState,
): OrderedExcalidrawElement[] {
  const localById = new Map<string, OrderedExcalidrawElement>();
  for (const element of localElements) {
    localById.set(element.id, element);
  }

  const reconciled: OrderedExcalidrawElement[] = [];
  const added = new Set<string>();

  for (const remote of remoteElements) {
    if (added.has(remote.id)) {
      continue;
    }
    const local = localById.get(remote.id);
    const discardRemote =
      local !== undefined &&
      (isLocallyEdited(appState, local) ||
        local.version > remote.version ||
        (local.version === remote.version && local.versionNonce < remote.versionNonce));
    reconciled.push(local && discardRemote ? local : remote);
    added.add(remote.id);
  }

  for (const local of localElements) {
    if (!added.has(local.id)) {
      reconciled.push(local);
      added.add(local.id);
    }
  }

  return reconciled.sort((left, right) => {
    const leftIndex = elementIndex(left);
    const rightIndex = elementIndex(right);
    if (leftIndex === rightIndex) {
      return 0;
    }
    return leftIndex < rightIndex ? -1 : 1;
  });
}

function readElement(map: Y.Map<unknown>): OrderedExcalidrawElement | null {
  const value = map.get("el");
  if (!isRecord(value) || typeof value.id !== "string") {
    return null;
  }
  return value as unknown as OrderedExcalidrawElement;
}

function elementVersion(element: ElementRecord): number {
  return typeof element.version === "number" ? element.version : 0;
}

function elementVersionNonce(element: ElementRecord): number {
  return typeof element.versionNonce === "number" ? element.versionNonce : 0;
}

function isNewerElement(a: ElementRecord, b: ElementRecord): boolean {
  const versionDelta = elementVersion(a) - elementVersion(b);
  if (versionDelta !== 0) {
    return versionDelta > 0;
  }
  return elementVersionNonce(a) > elementVersionNonce(b);
}

function sameElement(
  left: OrderedExcalidrawElement,
  right: OrderedExcalidrawElement,
): boolean {
  return left.version === right.version && left.versionNonce === right.versionNonce;
}

function sanitizeYElements(
  yElements: Y.Array<Y.Map<unknown>>,
  doc: Y.Doc,
  origin: unknown,
): void {
  const keep = new Map<string, { index: number; element: ElementRecord }>();
  const remove: number[] = [];

  yElements.toArray().forEach((map, index) => {
    const element = readElement(map);
    if (!element) {
      remove.push(index);
      return;
    }
    const record = element as unknown as ElementRecord;
    const previous = keep.get(element.id);
    if (!previous) {
      keep.set(element.id, { index, element: record });
      return;
    }
    if (isNewerElement(record, previous.element)) {
      remove.push(previous.index);
      keep.set(element.id, { index, element: record });
    } else {
      remove.push(index);
    }
  });

  if (remove.length === 0) {
    return;
  }

  remove.sort((left, right) => right - left);
  doc.transact(() => {
    for (const index of remove) {
      yElements.delete(index, 1);
    }
  }, origin);
}

function collectElements(
  yElements: Y.Array<Y.Map<unknown>>,
): OrderedExcalidrawElement[] {
  const elements: OrderedExcalidrawElement[] = [];
  const seen = new Set<string>();
  for (const map of yElements.toArray()) {
    const element = readElement(map);
    if (!element || seen.has(element.id)) {
      continue;
    }
    seen.add(element.id);
    elements.push(element);
  }
  return elements;
}

function seedElements(
  yElements: Y.Array<Y.Map<unknown>>,
  doc: Y.Doc,
  elements: SceneElements,
): void {
  if (elements.length === 0) {
    return;
  }
  doc.transact(() => {
    yElements.push(elements.map((element) => new Y.Map<unknown>([["el", element]])));
  }, LOCAL_ORIGIN);
}

function syncLocalElements(
  yElements: Y.Array<Y.Map<unknown>>,
  doc: Y.Doc,
  elements: SceneElements,
): void {
  sanitizeYElements(yElements, doc, LOCAL_ORIGIN);

  const working: string[] = [];
  const maps = new Map<string, Y.Map<unknown>>();
  for (const map of yElements.toArray()) {
    const element = readElement(map);
    if (!element) {
      continue;
    }
    working.push(element.id);
    if (!maps.has(element.id)) {
      maps.set(element.id, map);
    }
  }

  doc.transact(() => {
    for (let index = 0; index < elements.length; index += 1) {
      const desired = elements[index];
      if (!desired) {
        continue;
      }

      if (working[index] === desired.id) {
        const map = maps.get(desired.id);
        const current = map ? readElement(map) : null;
        if (map && (!current || !sameElement(current, desired))) {
          map.set("el", desired);
        }
        continue;
      }

      const existingIndex = working.indexOf(desired.id);
      let map = maps.get(desired.id);

      if (existingIndex >= 0 && map) {
        yElements.delete(existingIndex, 1);
        working.splice(existingIndex, 1);
        yElements.insert(index, [map]);
        working.splice(index, 0, desired.id);
        map.set("el", desired);
      } else {
        map = new Y.Map<unknown>([["el", desired]]);
        maps.set(desired.id, map);
        yElements.insert(index, [map]);
        working.splice(index, 0, desired.id);
      }
    }

    if (working.length > elements.length) {
      yElements.delete(elements.length, working.length - elements.length);
    }
  }, LOCAL_ORIGIN);
}

function isBinaryFileData(value: unknown): value is BinaryFileData {
  return (
    isRecord(value) && typeof value.id === "string" && typeof value.dataURL === "string"
  );
}

function readPointer(value: unknown): Collaborator["pointer"] | null {
  if (!isRecord(value)) {
    return null;
  }
  const x = value.x;
  const y = value.y;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  ) {
    return null;
  }
  return {
    x,
    y,
    tool: value.tool === "laser" ? "laser" : "pointer",
  };
}

function readColor(value: unknown): Collaborator["color"] | undefined {
  if (typeof value === "string") {
    return value ? { background: value, stroke: value } : undefined;
  }
  if (!isRecord(value)) {
    return undefined;
  }
  const background =
    typeof value.background === "string" ? value.background : undefined;
  const stroke = typeof value.stroke === "string" ? value.stroke : undefined;
  const resolvedBackground = background ?? stroke;
  const resolvedStroke = stroke ?? background;
  if (!resolvedBackground || !resolvedStroke) {
    return undefined;
  }
  return { background: resolvedBackground, stroke: resolvedStroke };
}

function readSelectedElementIds(
  value: unknown,
): AppState["selectedElementIds"] | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const selected: Record<string, true> = {};
  let found = false;
  for (const [key, item] of Object.entries(value)) {
    if (item === true) {
      selected[key] = true;
      found = true;
    }
  }
  return found ? selected : undefined;
}

function readUserState(value: unknown): Collaborator["userState"] {
  if (value === "active" || value === "away" || value === "idle") {
    return value as Collaborator["userState"];
  }
  return undefined;
}

function collectCollaborators(awareness: Awareness): Map<SocketId, Collaborator> {
  const collaborators = new Map<SocketId, Collaborator>();

  for (const [clientId, rawState] of awareness.getStates()) {
    if (clientId === awareness.clientID || !isRecord(rawState)) {
      continue;
    }

    const user = isRecord(rawState.user) ? rawState.user : {};
    const pointer = readPointer(rawState.pointer);
    const color = readColor(user.color);
    const selectedElementIds = readSelectedElementIds(rawState.selectedElementIds);
    const button =
      rawState.button === "down" || rawState.button === "up"
        ? rawState.button
        : undefined;
    const username =
      typeof user.name === "string" && user.name.trim() ? user.name.trim() : undefined;
    const avatarUrl = typeof user.avatarUrl === "string" ? user.avatarUrl : undefined;
    const userState = readUserState(user.state);

    const collaborator: Collaborator = {
      ...(pointer ? { pointer } : {}),
      ...(button ? { button } : {}),
      ...(selectedElementIds ? { selectedElementIds } : {}),
      ...(username ? { username } : {}),
      ...(color ? { color } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      ...(userState ? { userState } : {}),
    };
    collaborators.set(String(clientId) as SocketId, collaborator);
  }

  return collaborators;
}

export function bindExcalidraw(
  api: ExcalidrawImperativeAPI,
  doc: Y.Doc,
  awareness: Awareness,
  user: CollabUser,
): ExcalidrawCollaborationBinding {
  const yElements = doc.getArray<Y.Map<unknown>>(ELEMENTS_KEY);
  const yAssets = doc.getMap<unknown>(ASSETS_KEY);

  setLocalCollabUser(awareness, user);

  if (yElements.length === 0) {
    seedElements(yElements, doc, api.getSceneElements() as SceneElements);
  } else {
    sanitizeYElements(yElements, doc, LOCAL_ORIGIN);
    const remoteElements = collectElements(yElements);
    const merged = reconcileSceneElements(
      api.getSceneElements() as SceneElements,
      remoteElements,
      api.getAppState(),
    );
    api.updateScene({
      elements: merged,
      captureUpdate: CAPTURE_NEVER,
    });
  }

  if (yAssets.size === 0) {
    doc.transact(() => {
      for (const [id, file] of Object.entries(api.getFiles())) {
        if (isBinaryFileData(file)) {
          yAssets.set(id, file);
        }
      }
    }, LOCAL_ORIGIN);
  } else {
    const remoteFiles: BinaryFileData[] = [];
    for (const value of yAssets.values()) {
      if (isBinaryFileData(value)) {
        remoteFiles.push(value);
      }
    }
    if (remoteFiles.length > 0) {
      api.addFiles(remoteFiles);
    }
  }

  let localFileIds = new Set(Object.keys(api.getFiles()));

  const applyLocalScene = () => {
    syncLocalElements(yElements, doc, api.getSceneElements() as SceneElements);

    const files = api.getFiles();
    const nextFileIds = new Set(Object.keys(files));
    doc.transact(() => {
      for (const [id, file] of Object.entries(files)) {
        if (!localFileIds.has(id) && isBinaryFileData(file)) {
          yAssets.set(id, file);
        }
      }
      for (const id of localFileIds) {
        if (!nextFileIds.has(id)) {
          yAssets.delete(id);
        }
      }
    }, LOCAL_ORIGIN);
    localFileIds = nextFileIds;
  };

  let lastSelectedElementIds: AppState["selectedElementIds"] | null = null;

  const handleSceneChange = (
    _elements: readonly ExcalidrawElement[],
    appState: AppState,
  ) => {
    applyLocalScene();
    if (appState.selectedElementIds !== lastSelectedElementIds) {
      lastSelectedElementIds = appState.selectedElementIds;
      awareness.setLocalStateField("selectedElementIds", appState.selectedElementIds);
    }
  };

  const unsubscribeChange = api.onChange(handleSceneChange);

  const handleRemoteElements = (
    _events: Y.YEvent<Y.AbstractType<unknown>>[],
    transaction: Y.Transaction,
  ) => {
    if (transaction.origin === LOCAL_ORIGIN) {
      return;
    }

    sanitizeYElements(yElements, doc, LOCAL_ORIGIN);

    const remoteElements = collectElements(yElements);
    const merged = reconcileSceneElements(
      api.getSceneElements() as SceneElements,
      remoteElements,
      api.getAppState(),
    );
    api.updateScene({
      elements: merged,
      captureUpdate: CAPTURE_NEVER,
    });
  };

  const handleRemoteAssets = (
    event: Y.YMapEvent<unknown>,
    transaction: Y.Transaction,
  ) => {
    if (transaction.origin === LOCAL_ORIGIN) {
      return;
    }

    const added: BinaryFileData[] = [];
    for (const key of event.keysChanged) {
      const value = yAssets.get(key);
      if (isBinaryFileData(value)) {
        added.push(value);
        localFileIds.add(key);
      }
    }
    if (added.length > 0) {
      api.addFiles(added);
    }
  };

  yElements.observeDeep(handleRemoteElements);
  yAssets.observe(handleRemoteAssets);

  let collaborators = new Map<SocketId, Collaborator>();

  const syncCollaborators = () => {
    collaborators = collectCollaborators(awareness);
    api.updateScene({
      collaborators,
      captureUpdate: CAPTURE_NEVER,
    });
  };

  awareness.on("change", syncCollaborators);
  syncCollaborators();

  const onPointerUpdate = (payload: PointerUpdatePayload) => {
    const { pointer, button } = payload;
    if (
      !pointer ||
      typeof pointer.x !== "number" ||
      typeof pointer.y !== "number" ||
      !Number.isFinite(pointer.x) ||
      !Number.isFinite(pointer.y)
    ) {
      return;
    }
    awareness.setLocalStateField("pointer", {
      x: pointer.x,
      y: pointer.y,
      tool: pointer.tool === "laser" ? "laser" : "pointer",
    });
    awareness.setLocalStateField("button", button === "down" ? "down" : "up");
  };

  const followUser = (socketId: string, username = "") => {
    api.updateScene({
      appState: {
        userToFollow: {
          socketId: socketId as SocketId,
          username,
        },
      },
      captureUpdate: CAPTURE_NEVER,
    });
  };

  const unfollowUser = () => {
    api.updateScene({
      appState: { userToFollow: null },
      captureUpdate: CAPTURE_NEVER,
    });
  };

  let destroyed = false;

  const destroy = () => {
    if (destroyed) {
      return;
    }
    destroyed = true;

    unsubscribeChange();
    yElements.unobserveDeep(handleRemoteElements);
    yAssets.unobserve(handleRemoteAssets);
    awareness.off("change", syncCollaborators);

    try {
      api.updateScene({
        collaborators: new Map(),
        captureUpdate: CAPTURE_NEVER,
      });
    } catch {}

    if (awareness.getLocalState()) {
      awareness.setLocalStateField("pointer", null);
      awareness.setLocalStateField("button", null);
      awareness.setLocalStateField("selectedElementIds", null);
    }
  };

  return {
    get collaborators() {
      return collaborators;
    },
    onPointerUpdate,
    followUser,
    unfollowUser,
    destroy,
  };
}

export const bind = bindExcalidraw;

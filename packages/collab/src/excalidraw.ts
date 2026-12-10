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

export const MAX_SCENE_ELEMENTS = 5_000;
export const MAX_SCENE_BYTES = 16 * 1024 * 1024;
export const MAX_ASSETS = 100;
export const MAX_ASSET_BYTES = 5 * 1024 * 1024;
export const MAX_ELEMENT_ID_LENGTH = 160;
export const MAX_ASSET_ID_LENGTH = 160;
export const REMOTE_APPLY_LIMIT = 30;
export const REMOTE_APPLY_WINDOW_MS = 1_000;
export const REMOTE_APPLY_RETRY_MS = 250;

export const ALLOWED_ASSET_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
] as const;

const ALLOWED_ASSET_MIME_SET = new Set<string>(ALLOWED_ASSET_MIME_TYPES);
const ASSET_DATA_URL_PATTERN =
  /^data:([a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*)(?:;[^,]*)?;base64,/i;

const textEncoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}

export function measureElementBytes(element: unknown): number {
  try {
    return utf8ByteLength(JSON.stringify(element) ?? "");
  } catch {
    return MAX_SCENE_BYTES + 1;
  }
}

export function measureElementsBytes(elements: readonly unknown[]): number {
  let total = 0;
  for (const element of elements) {
    total += measureElementBytes(element);
  }
  return total;
}

export function assetMimeType(dataURL: string): string | null {
  const match = ASSET_DATA_URL_PATTERN.exec(dataURL);
  return match?.[1]?.toLowerCase() ?? null;
}

export function isAllowedAssetMimeType(mimeType: string): boolean {
  return ALLOWED_ASSET_MIME_SET.has(mimeType.trim().toLowerCase());
}

export function dataUrlByteLength(dataURL: string): number {
  const comma = dataURL.indexOf(",");
  if (comma < 0) {
    return utf8ByteLength(dataURL);
  }
  const payload = dataURL.slice(comma + 1);
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export function isValidSceneElement(value: unknown): value is OrderedExcalidrawElement {
  if (!isRecord(value)) {
    return false;
  }
  const id = value.id;
  return typeof id === "string" && id.length > 0 && id.length <= MAX_ELEMENT_ID_LENGTH;
}

export function isValidAsset(
  value: unknown,
  maxBytes = MAX_ASSET_BYTES,
): value is BinaryFileData {
  if (!isRecord(value)) {
    return false;
  }
  const id = value.id;
  const dataURL = value.dataURL;
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    id.length > MAX_ASSET_ID_LENGTH ||
    typeof dataURL !== "string"
  ) {
    return false;
  }
  const mimeType = assetMimeType(dataURL);
  if (!mimeType || !isAllowedAssetMimeType(mimeType)) {
    return false;
  }
  if (typeof value.mimeType === "string" && value.mimeType.toLowerCase() !== mimeType) {
    return false;
  }
  return utf8ByteLength(dataURL) <= maxBytes && dataUrlByteLength(dataURL) <= maxBytes;
}

export interface RemoteApplyRateState {
  windowStart: number;
  count: number;
}

export function createRemoteApplyRateState(now: number): RemoteApplyRateState {
  return { windowStart: now, count: 0 };
}

export function consumeRemoteApplyRate(
  state: RemoteApplyRateState,
  now: number,
  limit = REMOTE_APPLY_LIMIT,
  windowMs = REMOTE_APPLY_WINDOW_MS,
): { allowed: boolean; state: RemoteApplyRateState } {
  if (now - state.windowStart >= windowMs) {
    return { allowed: true, state: { windowStart: now, count: 1 } };
  }
  if (state.count >= limit) {
    return { allowed: false, state };
  }
  return {
    allowed: true,
    state: { windowStart: state.windowStart, count: state.count + 1 },
  };
}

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
  return isValidSceneElement(value) ? value : null;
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

export function sanitizeYElements(
  yElements: Y.Array<Y.Map<unknown>>,
  doc: Y.Doc,
  origin: unknown,
  maxElements = MAX_SCENE_ELEMENTS,
  maxBytes = MAX_SCENE_BYTES,
): number {
  const keep = new Map<
    string,
    { index: number; element: ElementRecord; bytes: number }
  >();
  const remove: number[] = [];
  let retainedBytes = 0;

  yElements.toArray().forEach((map, index) => {
    const element = readElement(map);
    if (!element) {
      remove.push(index);
      return;
    }
    const record = element as unknown as ElementRecord;
    const size = measureElementBytes(record);
    if (size > maxBytes) {
      remove.push(index);
      return;
    }

    const previous = keep.get(element.id);
    if (!previous) {
      if (keep.size >= maxElements || retainedBytes + size > maxBytes) {
        remove.push(index);
        return;
      }
      keep.set(element.id, { index, element: record, bytes: size });
      retainedBytes += size;
      return;
    }

    if (isNewerElement(record, previous.element)) {
      const nextBytes = retainedBytes - previous.bytes + size;
      if (nextBytes > maxBytes) {
        remove.push(index);
        return;
      }
      remove.push(previous.index);
      keep.set(element.id, { index, element: record, bytes: size });
      retainedBytes = nextBytes;
    } else {
      remove.push(index);
    }
  });

  if (remove.length > 0) {
    remove.sort((left, right) => right - left);
    doc.transact(() => {
      for (const index of remove) {
        yElements.delete(index, 1);
      }
    }, origin);
  }

  return remove.length;
}

export function collectElements(
  yElements: Y.Array<Y.Map<unknown>>,
): OrderedExcalidrawElement[] {
  const elements: OrderedExcalidrawElement[] = [];
  const seen = new Set<string>();
  for (const map of yElements.toArray()) {
    const element = readElement(map);
    if (!element || seen.has(element.id)) {
      continue;
    }
    if (elements.length >= MAX_SCENE_ELEMENTS) {
      break;
    }
    seen.add(element.id);
    elements.push(element);
  }
  return elements;
}

function measureAssetBytes(value: unknown): number {
  if (!isValidAsset(value)) {
    return 0;
  }
  return utf8ByteLength(value.dataURL) + utf8ByteLength(value.id);
}

export function sanitizeYAssets(
  yAssets: Y.Map<unknown>,
  doc: Y.Doc,
  origin: unknown,
): number {
  const remove: string[] = [];
  let kept = 0;

  for (const key of Array.from(yAssets.keys())) {
    const value = yAssets.get(key);
    if (!isValidAsset(value) || typeof key !== "string") {
      remove.push(key);
      continue;
    }
    if (kept >= MAX_ASSETS) {
      remove.push(key);
      continue;
    }
    kept += 1;
  }

  if (remove.length === 0) {
    return 0;
  }

  doc.transact(() => {
    for (const key of remove) {
      yAssets.delete(key);
    }
  }, origin);
  return remove.length;
}

export function measureYSceneBytes(
  yElements: Y.Array<Y.Map<unknown>>,
  yAssets: Y.Map<unknown>,
): number {
  let total = 0;
  for (const map of yElements.toArray()) {
    const element = readElement(map);
    if (element) {
      total += measureElementBytes(element);
    }
  }
  for (const value of yAssets.values()) {
    total += measureAssetBytes(value);
  }
  return total;
}

export function enforceSceneLimits(
  yElements: Y.Array<Y.Map<unknown>>,
  yAssets: Y.Map<unknown>,
  doc: Y.Doc,
  origin: unknown,
): number {
  let removed =
    sanitizeYElements(yElements, doc, origin) + sanitizeYAssets(yAssets, doc, origin);

  let total = measureYSceneBytes(yElements, yAssets);
  if (total <= MAX_SCENE_BYTES) {
    return removed;
  }

  const assetKeys = Array.from(yAssets.keys());
  const removeAssets: string[] = [];
  for (
    let index = assetKeys.length - 1;
    index >= 0 && total > MAX_SCENE_BYTES;
    index -= 1
  ) {
    const key = assetKeys[index];
    if (key === undefined) {
      continue;
    }
    const value = yAssets.get(key);
    total -= measureAssetBytes(value);
    removeAssets.push(key);
  }

  const maps = yElements.toArray();
  const removeElements: number[] = [];
  for (let index = maps.length - 1; index >= 0 && total > MAX_SCENE_BYTES; index -= 1) {
    const map = maps[index];
    if (!map) {
      continue;
    }
    const element = readElement(map);
    if (element) {
      total -= measureElementBytes(element);
    }
    removeElements.push(index);
  }

  if (removeAssets.length > 0 || removeElements.length > 0) {
    doc.transact(() => {
      for (const key of removeAssets) {
        yAssets.delete(key);
      }
      for (const index of removeElements) {
        yElements.delete(index, 1);
      }
    }, origin);
    removed += removeAssets.length + removeElements.length;
  }

  return removed;
}

function limitSceneElements(elements: SceneElements): OrderedExcalidrawElement[] {
  const limited: OrderedExcalidrawElement[] = [];
  let total = 0;
  for (const element of elements) {
    if (!isValidSceneElement(element)) {
      continue;
    }
    const size = measureElementBytes(element);
    if (limited.length >= MAX_SCENE_ELEMENTS || total + size > MAX_SCENE_BYTES) {
      break;
    }
    limited.push(element);
    total += size;
  }
  return limited;
}

function seedElements(
  yElements: Y.Array<Y.Map<unknown>>,
  doc: Y.Doc,
  elements: SceneElements,
): void {
  const limited = limitSceneElements(elements);
  if (limited.length === 0) {
    return;
  }
  doc.transact(() => {
    yElements.push(limited.map((element) => new Y.Map<unknown>([["el", element]])));
  }, LOCAL_ORIGIN);
}

function syncLocalElements(
  yElements: Y.Array<Y.Map<unknown>>,
  yAssets: Y.Map<unknown>,
  doc: Y.Doc,
  elements: SceneElements,
): void {
  enforceSceneLimits(yElements, yAssets, doc, LOCAL_ORIGIN);
  const limitedElements = limitSceneElements(elements);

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
    for (let index = 0; index < limitedElements.length; index += 1) {
      const desired = limitedElements[index];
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

    if (working.length > limitedElements.length) {
      yElements.delete(limitedElements.length, working.length - limitedElements.length);
    }
  }, LOCAL_ORIGIN);
}

function isBinaryFileData(value: unknown): value is BinaryFileData {
  return isValidAsset(value);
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

  const initialSceneOversized =
    yElements.length > MAX_SCENE_ELEMENTS ||
    yAssets.size > MAX_ASSETS ||
    measureYSceneBytes(yElements, yAssets) > MAX_SCENE_BYTES;

  if (yElements.length === 0) {
    seedElements(yElements, doc, api.getSceneElements() as SceneElements);
  } else {
    enforceSceneLimits(yElements, yAssets, doc, LOCAL_ORIGIN);
    if (!initialSceneOversized) {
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
  }

  const localFiles = api.getFiles();
  if (yAssets.size === 0) {
    doc.transact(() => {
      let added = 0;
      for (const [id, file] of Object.entries(localFiles)) {
        if (isBinaryFileData(file) && added < MAX_ASSETS) {
          yAssets.set(id, file);
          added += 1;
        }
      }
    }, LOCAL_ORIGIN);
  } else {
    sanitizeYAssets(yAssets, doc, LOCAL_ORIGIN);
    const remoteFiles: BinaryFileData[] = [];
    for (const value of yAssets.values()) {
      if (isBinaryFileData(value) && remoteFiles.length < MAX_ASSETS) {
        remoteFiles.push(value);
      }
    }
    if (remoteFiles.length > 0) {
      api.addFiles(remoteFiles);
    }
  }

  let localFileIds = new Set(
    Object.keys(localFiles).filter((id) => isBinaryFileData(localFiles[id])),
  );

  const applyLocalScene = () => {
    syncLocalElements(yElements, yAssets, doc, api.getSceneElements() as SceneElements);

    const files = api.getFiles();
    const nextFileIds = new Set(Object.keys(files));
    doc.transact(() => {
      for (const [id, file] of Object.entries(files)) {
        if (
          !localFileIds.has(id) &&
          isBinaryFileData(file) &&
          yAssets.size < MAX_ASSETS
        ) {
          yAssets.set(id, file);
        }
      }
      for (const id of localFileIds) {
        if (!nextFileIds.has(id)) {
          yAssets.delete(id);
        }
      }
    }, LOCAL_ORIGIN);
    enforceSceneLimits(yElements, yAssets, doc, LOCAL_ORIGIN);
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

  let remoteApplyRate = createRemoteApplyRateState(Date.now());
  let remoteAssetApplyRate = createRemoteApplyRateState(Date.now());
  let remoteApplyTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  const applyRemoteElements = () => {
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

  const requestRemoteElements = () => {
    const rate = consumeRemoteApplyRate(remoteApplyRate, Date.now());
    remoteApplyRate = rate.state;
    if (rate.allowed) {
      applyRemoteElements();
      return;
    }
    if (remoteApplyTimer !== null) {
      return;
    }
    remoteApplyTimer = setTimeout(() => {
      remoteApplyTimer = null;
      if (!destroyed) {
        remoteApplyRate = createRemoteApplyRateState(Date.now());
        applyRemoteElements();
      }
    }, REMOTE_APPLY_RETRY_MS);
  };

  const handleRemoteElements = (
    _events: Y.YEvent<Y.AbstractType<unknown>>[],
    transaction: Y.Transaction,
  ) => {
    if (transaction.origin === LOCAL_ORIGIN) {
      return;
    }

    const oversized =
      yElements.length > MAX_SCENE_ELEMENTS ||
      measureYSceneBytes(yElements, yAssets) > MAX_SCENE_BYTES;
    enforceSceneLimits(yElements, yAssets, doc, LOCAL_ORIGIN);
    if (oversized) {
      return;
    }

    requestRemoteElements();
  };

  const handleRemoteAssets = (
    event: Y.YMapEvent<unknown>,
    transaction: Y.Transaction,
  ) => {
    if (transaction.origin === LOCAL_ORIGIN) {
      return;
    }

    const added: BinaryFileData[] = [];
    let rejected = yAssets.size > MAX_ASSETS;
    for (const key of event.keysChanged) {
      const value = yAssets.get(key);
      if (value === undefined) {
        localFileIds.delete(key);
        continue;
      }
      if (!isBinaryFileData(value) || yAssets.size > MAX_ASSETS) {
        rejected = true;
        continue;
      }
      added.push(value);
      localFileIds.add(key);
    }

    if (rejected) {
      sanitizeYAssets(yAssets, doc, LOCAL_ORIGIN);
      return;
    }
    if (added.length > 0) {
      const rate = consumeRemoteApplyRate(remoteAssetApplyRate, Date.now());
      remoteAssetApplyRate = rate.state;
      if (rate.allowed) {
        api.addFiles(added);
      }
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

  const destroy = () => {
    if (destroyed) {
      return;
    }
    destroyed = true;

    if (remoteApplyTimer !== null) {
      clearTimeout(remoteApplyTimer);
      remoteApplyTimer = null;
    }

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

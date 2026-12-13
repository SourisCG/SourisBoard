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

const LOCAL_SYNC_INTERVAL_MS = 32;
const POINTER_SYNC_INTERVAL_MS = 50;
const REMOTE_APPLY_DELAY_MS = 0;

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
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) >= 0x80) {
      return textEncoder.encode(value).byteLength;
    }
  }
  return value.length;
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

interface LocalElementCache {
  readonly bytes: Map<string, number>;
}

function isRecord(value: unknown): value is ElementRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneElement<T>(element: T): T {
  if (typeof globalThis.structuredClone === "function") {
    return globalThis.structuredClone(element);
  }
  return JSON.parse(JSON.stringify(element)) as T;
}

function elementIndex(element: OrderedExcalidrawElement): string {
  const value = (element as unknown as ElementRecord).index;
  return typeof value === "string" ? value : "";
}

function isLocallyEdited(appState: AppState, local: OrderedExcalidrawElement): boolean {
  const state = appState as unknown as {
    editingElement?: { id?: string } | null;
    editingTextElement?: { id?: string } | null;
    resizingElement?: { id?: string } | null;
    draggingElement?: { id?: string } | null;
    newElement?: { id?: string } | null;
  };
  return (
    local.id === state.editingElement?.id ||
    local.id === state.editingTextElement?.id ||
    local.id === state.resizingElement?.id ||
    local.id === state.draggingElement?.id ||
    local.id === state.newElement?.id
  );
}

function compareElements(
  left: OrderedExcalidrawElement,
  right: OrderedExcalidrawElement,
): number {
  const leftIndex = elementIndex(left);
  const rightIndex = elementIndex(right);
  if (leftIndex !== rightIndex) {
    return leftIndex < rightIndex ? -1 : 1;
  }
  if (left.id === right.id) {
    return 0;
  }
  return left.id < right.id ? -1 : 1;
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
    if (local !== undefined && sameElement(local, remote)) {
      reconciled.push(local);
      added.add(remote.id);
      continue;
    }
    const discardRemote =
      local !== undefined &&
      (isLocallyEdited(appState, local) ||
        local.version > remote.version ||
        (local.version === remote.version && local.versionNonce < remote.versionNonce));
    reconciled.push(local && discardRemote ? local : cloneElement(remote));
    added.add(remote.id);
  }

  for (const local of localElements) {
    if (!added.has(local.id)) {
      reconciled.push(local);
      added.add(local.id);
    }
  }

  return reconciled.sort(compareElements);
}

function peekElement(value: unknown): OrderedExcalidrawElement | null {
  const candidate = value instanceof Y.Map ? value.get("el") : value;
  return isValidSceneElement(candidate)
    ? (candidate as OrderedExcalidrawElement)
    : null;
}

function readElement(value: unknown): OrderedExcalidrawElement | null {
  const candidate = peekElement(value);
  return candidate ? cloneElement(candidate) : null;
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
  return elementVersionNonce(a) < elementVersionNonce(b);
}

function sameElement(
  left: OrderedExcalidrawElement,
  right: OrderedExcalidrawElement,
): boolean {
  return left.version === right.version && left.versionNonce === right.versionNonce;
}

export function sanitizeYElements(
  yElements: Y.Map<unknown>,
  doc: Y.Doc,
  origin: unknown,
  maxElements = MAX_SCENE_ELEMENTS,
  maxBytes = MAX_SCENE_BYTES,
): number {
  const keep = new Set<string>();
  const remove: string[] = [];
  let retainedBytes = 0;

  for (const key of Array.from(yElements.keys())) {
    const element = readElement(yElements.get(key));
    if (!element || key !== element.id || keep.has(element.id)) {
      remove.push(key);
      continue;
    }
    const size = measureElementBytes(element);
    if (size > maxBytes) {
      remove.push(key);
      continue;
    }
    if (keep.size >= maxElements || retainedBytes + size > maxBytes) {
      remove.push(key);
      continue;
    }
    keep.add(element.id);
    retainedBytes += size;
  }

  if (remove.length > 0) {
    doc.transact(() => {
      for (const key of remove) {
        yElements.delete(key);
      }
    }, origin);
  }

  return remove.length;
}

export function collectElements(
  yElements: Y.Map<unknown>,
): OrderedExcalidrawElement[] {
  const elements: OrderedExcalidrawElement[] = [];
  for (const value of yElements.values()) {
    const element = peekElement(value);
    if (!element) {
      continue;
    }
    if (elements.length >= MAX_SCENE_ELEMENTS) {
      break;
    }
    elements.push(element);
  }
  return elements.sort(compareElements);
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
  yElements: Y.Map<unknown>,
  yAssets: Y.Map<unknown>,
): number {
  let total = 0;
  for (const value of yElements.values()) {
    const element = readElement(value);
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
  yElements: Y.Map<unknown>,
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

  const elementKeys = Array.from(yElements.keys());
  const removeElements: string[] = [];
  for (
    let index = elementKeys.length - 1;
    index >= 0 && total > MAX_SCENE_BYTES;
    index -= 1
  ) {
    const key = elementKeys[index];
    if (key === undefined) {
      continue;
    }
    const element = readElement(yElements.get(key));
    if (element) {
      total -= measureElementBytes(element);
    }
    removeElements.push(key);
  }

  if (removeAssets.length > 0 || removeElements.length > 0) {
    doc.transact(() => {
      for (const key of removeAssets) {
        yAssets.delete(key);
      }
      for (const key of removeElements) {
        yElements.delete(key);
      }
    }, origin);
    removed += removeAssets.length + removeElements.length;
  }

  return removed;
}

function limitSceneElements(elements: SceneElements): OrderedExcalidrawElement[] {
  const limited: OrderedExcalidrawElement[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const element of elements) {
    if (!isValidSceneElement(element) || seen.has(element.id)) {
      continue;
    }
    const size = measureElementBytes(element);
    if (limited.length >= MAX_SCENE_ELEMENTS || total + size > MAX_SCENE_BYTES) {
      break;
    }
    seen.add(element.id);
    limited.push(element);
    total += size;
  }
  return limited;
}

function seedElements(
  yElements: Y.Map<unknown>,
  doc: Y.Doc,
  elements: SceneElements,
): void {
  const limited = limitSceneElements(elements);
  if (limited.length === 0) {
    return;
  }
  doc.transact(() => {
    for (const element of limited) {
      yElements.set(element.id, cloneElement(element));
    }
  }, LOCAL_ORIGIN);
}

function rebuildElementBytes(
  yElements: Y.Map<unknown>,
  cache: LocalElementCache,
): void {
  cache.bytes.clear();
  for (const value of yElements.values()) {
    const element = readElement(value);
    if (element) {
      cache.bytes.set(element.id, measureElementBytes(element));
    }
  }
}

function syncLocalElements(
  yElements: Y.Map<unknown>,
  doc: Y.Doc,
  elements: SceneElements,
  cache: LocalElementCache,
): void {
  const desired = new Map<string, OrderedExcalidrawElement>();
  for (const element of elements) {
    if (!isValidSceneElement(element)) {
      continue;
    }
    const current = desired.get(element.id);
    if (
      !current ||
      isNewerElement(element as unknown as ElementRecord, current as unknown as ElementRecord)
    ) {
      desired.set(element.id, element);
    }
  }

  let total = 0;
  for (const size of cache.bytes.values()) {
    total += size;
  }
  let count = yElements.size;

  doc.transact(() => {
    for (const element of desired.values()) {
      const hasKey = yElements.has(element.id);
      const stored = peekElement(yElements.get(element.id));
      if (stored && sameElement(stored, element)) {
        continue;
      }

      const size = measureElementBytes(element);
      const previousBytes = cache.bytes.get(element.id) ?? 0;
      const nextTotal = total - previousBytes + size;
      if (!hasKey && count >= MAX_SCENE_ELEMENTS) {
        continue;
      }
      if (size > MAX_SCENE_BYTES || nextTotal > MAX_SCENE_BYTES) {
        continue;
      }
      if (
        stored &&
        isNewerElement(stored as unknown as ElementRecord, element as unknown as ElementRecord)
      ) {
        continue;
      }

      yElements.set(element.id, cloneElement(element));
      total = nextTotal;
      cache.bytes.set(element.id, size);
      if (!hasKey) {
        count += 1;
      }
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

function readSceneElements(api: ExcalidrawImperativeAPI): SceneElements {
  const candidate = api as unknown as {
    getSceneElementsIncludingDeleted?: () => readonly ExcalidrawElement[];
  };
  if (typeof candidate.getSceneElementsIncludingDeleted === "function") {
    return candidate.getSceneElementsIncludingDeleted() as SceneElements;
  }
  return api.getSceneElements() as SceneElements;
}

export function bindExcalidraw(
  api: ExcalidrawImperativeAPI,
  doc: Y.Doc,
  awareness: Awareness,
  user: CollabUser,
): ExcalidrawCollaborationBinding {
  const yElements = doc.getMap<unknown>(ELEMENTS_KEY);
  const yAssets = doc.getMap<unknown>(ASSETS_KEY);
  const elementCache: LocalElementCache = { bytes: new Map() };

  let applyingRemote = 0;
  let destroyed = false;

  const updateSceneRemote = (scene: Parameters<ExcalidrawImperativeAPI["updateScene"]>[0]) => {
    applyingRemote += 1;
    try {
      api.updateScene(scene);
    } finally {
      applyingRemote -= 1;
    }
  };

  setLocalCollabUser(awareness, user);

  const initialSceneOversized =
    yElements.size > MAX_SCENE_ELEMENTS ||
    yAssets.size > MAX_ASSETS ||
    measureYSceneBytes(yElements, yAssets) > MAX_SCENE_BYTES;

  if (yElements.size === 0) {
    seedElements(yElements, doc, readSceneElements(api));
  } else {
    enforceSceneLimits(yElements, yAssets, doc, LOCAL_ORIGIN);
    if (!initialSceneOversized) {
      const remoteElements = collectElements(yElements);
      const merged = reconcileSceneElements(
        readSceneElements(api),
        remoteElements,
        api.getAppState(),
      );
      updateSceneRemote({
        elements: merged,
        captureUpdate: CAPTURE_NEVER,
      });
    }
  }

  rebuildElementBytes(yElements, elementCache);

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

  let localSyncTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSyncedElements: readonly ExcalidrawElement[] | null = null;
  let lastSyncedVersions: number[] = [];
  let lastSyncedNonces: number[] = [];
  let lastFilesRef: Record<string, BinaryFileData> | null = null;

  const hasElementChanges = (elements: readonly ExcalidrawElement[]): boolean => {
    if (!lastSyncedElements || elements.length !== lastSyncedElements.length) {
      return true;
    }
    for (let i = 0; i < elements.length; i += 1) {
      const el = elements[i]!;
      if (
        el !== lastSyncedElements[i] ||
        el.version !== lastSyncedVersions[i] ||
        el.versionNonce !== lastSyncedNonces[i]
      ) {
        return true;
      }
    }
    return false;
  };

  const recordSyncedElements = (elements: readonly ExcalidrawElement[]) => {
    lastSyncedElements = elements;
    lastSyncedVersions = elements.map((el) => el.version);
    lastSyncedNonces = elements.map((el) => el.versionNonce);
  };

  const applyLocalScene = () => {
    const sceneElements = readSceneElements(api);
    if (hasElementChanges(sceneElements)) {
      syncLocalElements(yElements, doc, sceneElements, elementCache);
      recordSyncedElements(sceneElements);
    }

    const files = api.getFiles();
    if (files !== lastFilesRef) {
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
      localFileIds = nextFileIds;
      lastFilesRef = files;
    }
  };

  const scheduleLocalScene = () => {
    if (destroyed || localSyncTimer !== null) {
      return;
    }
    localSyncTimer = setTimeout(() => {
      localSyncTimer = null;
      if (destroyed) {
        return;
      }
      applyLocalScene();
    }, LOCAL_SYNC_INTERVAL_MS);
  };

  let lastSelectedElementIds: AppState["selectedElementIds"] | null = null;

  const handleSceneChange = (
    elements: readonly ExcalidrawElement[],
    appState: AppState,
  ) => {
    if (applyingRemote > 0) {
      return;
    }
    if (hasElementChanges(elements) || api.getFiles() !== lastFilesRef) {
      scheduleLocalScene();
    }
    if (appState.selectedElementIds !== lastSelectedElementIds) {
      lastSelectedElementIds = appState.selectedElementIds;
      awareness.setLocalStateField("selectedElementIds", appState.selectedElementIds);
    }
  };

  const unsubscribeChange = api.onChange(handleSceneChange);

  let remoteApplyRate = createRemoteApplyRateState(Date.now());
  let remoteAssetApplyRate = createRemoteApplyRateState(Date.now());
  let remoteApplyTimer: ReturnType<typeof setTimeout> | null = null;

  const applyRemoteElements = () => {
    if (destroyed) {
      return;
    }
    const remoteElements = collectElements(yElements);
    const merged = reconcileSceneElements(
      readSceneElements(api),
      remoteElements,
      api.getAppState(),
    );
    updateSceneRemote({
      elements: merged,
      captureUpdate: CAPTURE_NEVER,
    });

    const remoteById = new Map(remoteElements.map((element) => [element.id, element]));
    let localWon = false;
    for (const element of merged) {
      const remote = remoteById.get(element.id);
      if (remote && !sameElement(element, remote)) {
        localWon = true;
        break;
      }
    }
    if (localWon) {
      syncLocalElements(yElements, doc, readSceneElements(api), elementCache);
    }
  };

  const scheduleRemoteRetry = () => {
    if (remoteApplyTimer !== null || destroyed) {
      return;
    }
    remoteApplyTimer = setTimeout(() => {
      remoteApplyTimer = null;
      if (destroyed) {
        return;
      }
      remoteApplyRate = createRemoteApplyRateState(Date.now());
      applyRemoteElements();
    }, REMOTE_APPLY_RETRY_MS);
  };

  const requestRemoteElements = () => {
    if (destroyed || remoteApplyTimer !== null) {
      return;
    }
    remoteApplyTimer = setTimeout(() => {
      remoteApplyTimer = null;
      if (destroyed) {
        return;
      }
      const rate = consumeRemoteApplyRate(remoteApplyRate, Date.now());
      remoteApplyRate = rate.state;
      if (rate.allowed) {
        applyRemoteElements();
        return;
      }
      scheduleRemoteRetry();
    }, REMOTE_APPLY_DELAY_MS);
  };

  const handleRemoteElements = (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
    transaction: Y.Transaction,
  ) => {
    if (transaction.origin === LOCAL_ORIGIN) {
      return;
    }

    let handledIncrementally = events.length > 0;
    let hasInvalidElement = false;
    for (const event of events) {
      if (event.target === yElements && event instanceof Y.YMapEvent) {
        for (const key of event.keysChanged) {
          const value = yElements.get(key);
          if (value === undefined) {
            elementCache.bytes.delete(key);
            continue;
          }
          const element = peekElement(value);
          if (!element || element.id !== key || key.length > MAX_ELEMENT_ID_LENGTH) {
            hasInvalidElement = true;
            elementCache.bytes.delete(key);
          } else {
            elementCache.bytes.set(key, measureElementBytes(element));
          }
        }
      } else {
        handledIncrementally = false;
        break;
      }
    }
    if (!handledIncrementally) {
      rebuildElementBytes(yElements, elementCache);
    }

    let totalElementBytes = 0;
    for (const size of elementCache.bytes.values()) {
      totalElementBytes += size;
    }
    let totalAssetBytes = 0;
    if (yAssets.size > 0) {
      for (const asset of yAssets.values()) {
        totalAssetBytes += measureAssetBytes(asset);
      }
    }

    const oversized =
      yElements.size > MAX_SCENE_ELEMENTS ||
      totalElementBytes + totalAssetBytes > MAX_SCENE_BYTES;

    if (!handledIncrementally || hasInvalidElement || oversized) {
      enforceSceneLimits(yElements, yAssets, doc, LOCAL_ORIGIN);
      rebuildElementBytes(yElements, elementCache);
      if (oversized) {
        return;
      }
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

  const syncCollaborators = (changes?: {
    added: number[];
    updated: number[];
    removed: number[];
  }) => {
    if (changes) {
      const onlyLocalCursor =
        changes.added.length === 0 &&
        changes.removed.length === 0 &&
        changes.updated.length === 1 &&
        changes.updated[0] === awareness.clientID;
      if (onlyLocalCursor) {
        return;
      }
    }
    collaborators = collectCollaborators(awareness);
    updateSceneRemote({
      collaborators,
      captureUpdate: CAPTURE_NEVER,
    });
  };

  awareness.on("change", syncCollaborators);
  syncCollaborators();

  let pendingPointer: PointerUpdatePayload["pointer"] | null = null;
  let pendingButton: "down" | "up" | null = null;
  let pointerTimer: ReturnType<typeof setTimeout> | null = null;

  const flushPointer = () => {
    pointerTimer = null;
    if (destroyed || !pendingPointer) {
      return;
    }
    const pointer = pendingPointer;
    const button = pendingButton;
    pendingPointer = null;
    pendingButton = null;

    const current = awareness.getLocalState() ?? {};
    const currentButton =
      current.button === "down" || current.button === "up" ? current.button : "up";
    awareness.setLocalState({
      ...current,
      pointer,
      button: button ?? currentButton,
    });
  };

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
    pendingPointer = {
      x: pointer.x,
      y: pointer.y,
      tool: pointer.tool === "laser" ? "laser" : "pointer",
    };
    pendingButton = button === "down" ? "down" : "up";
    if (pointerTimer !== null) {
      return;
    }
    pointerTimer = setTimeout(flushPointer, POINTER_SYNC_INTERVAL_MS);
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

    if (localSyncTimer !== null) {
      clearTimeout(localSyncTimer);
      localSyncTimer = null;
    }
    if (remoteApplyTimer !== null) {
      clearTimeout(remoteApplyTimer);
      remoteApplyTimer = null;
    }
    if (pointerTimer !== null) {
      clearTimeout(pointerTimer);
      pointerTimer = null;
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

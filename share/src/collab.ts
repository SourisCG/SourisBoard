import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  bindExcalidraw as bindExcalidrawSource,
  createCollabSession as createCollabSessionSource,
} from "@souris/collab";
import type {
  CollabSession,
  CollabSessionOptions,
  CollabUser,
  ExcalidrawCollaborationBinding,
} from "@souris/collab";
import type { Doc } from "yjs";

type Awareness = CollabSession["awareness"];

export type {
  CollabSession,
  CollabUser,
  ExcalidrawCollaborationBinding,
} from "@souris/collab";

export const PARTICIPANT_COLORS = [
  "#9327ff",
  "#00b5ff",
  "#f7931e",
  "#48a982",
  "#fb006d",
  "#7e1fe0",
  "#0092d6",
  "#c96f0d",
] as const;

export interface PointerState {
  x: number;
  y: number;
}

export interface Participant {
  id: string;
  socketId: string;
  name: string;
  color: string;
  isSelf: boolean;
  pointer: PointerState | null;
}

export interface ShareConnectionStatus {
  signaling: "connecting" | "online" | "offline";
  peers: number;
  synced: boolean;
}

type StoreRecord = Record<string, unknown>;

function isRecord(value: unknown): value is StoreRecord {
  return typeof value === "object" && value !== null;
}

function hashText(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

export function createCollabUser(name: string): CollabUser {
  const id =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const color =
    PARTICIPANT_COLORS[hashText(id) % PARTICIPANT_COLORS.length] ?? "#9327ff";
  return { id, name: name.trim().slice(0, 40), color };
}

export async function createShareSession(
  options: CollabSessionOptions,
): Promise<CollabSession> {
  return createCollabSessionSource(options);
}

export function subscribeAwareness(
  awareness: Awareness,
  onChange: () => void,
): () => void {
  const handler = () => onChange();
  awareness.on("change", handler);
  return () => {
    awareness.off("change", handler);
  };
}

function readPointer(value: unknown): PointerState | null {
  if (!isRecord(value)) {
    return null;
  }
  const x = value.x;
  const y = value.y;
  if (typeof x !== "number" || typeof y !== "number") {
    return null;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return { x, y };
}

function readName(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : null;
}

function readColor(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 64
    ? value
    : null;
}

export function readParticipants(
  awareness: Awareness,
  selfId: string,
  fallbackName: string,
): Participant[] {
  const participants: Participant[] = [];
  for (const [clientId, rawState] of awareness.getStates()) {
    const state = isRecord(rawState) ? rawState : {};
    const rawUser = isRecord(state.user) ? state.user : {};
    const socketId = String(clientId);
    const storedId =
      typeof rawUser.id === "string"
        ? rawUser.id
        : typeof state.id === "string"
          ? state.id
          : `client:${socketId}`;
    const fallbackColor =
      PARTICIPANT_COLORS[hashText(storedId) % PARTICIPANT_COLORS.length] ?? "#9327ff";
    const pointer = readPointer(state.pointer) ?? readPointer(rawUser.pointer) ?? null;
    const isSelf = storedId === selfId || clientId === awareness.clientID;

    participants.push({
      id: storedId,
      socketId,
      name:
        readName(rawUser.name) ??
        readName(state.name) ??
        (isSelf ? fallbackName : "Guest"),
      color: readColor(rawUser.color) ?? readColor(state.color) ?? fallbackColor,
      isSelf,
      pointer,
    });
  }

  return participants.sort((left, right) => {
    if (left.isSelf !== right.isSelf) {
      return left.isSelf ? -1 : 1;
    }
    return left.name.localeCompare(right.name);
  });
}

export function bindShareExcalidraw(
  api: ExcalidrawImperativeAPI,
  doc: Doc,
  awareness: Awareness,
  user: CollabUser,
  onError: () => void,
): ExcalidrawCollaborationBinding | null {
  try {
    return bindExcalidrawSource(api, doc, awareness, user);
  } catch {
    onError();
    return null;
  }
}

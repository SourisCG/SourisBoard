const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const ROOM_ID_BYTES = 16;
const ROOM_KEY_BYTES = 32;

const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const ROOM_KEY_PATTERN = /^[A-Za-z0-9._~-]{1,1024}$/;

export const MAX_ROOM_KEY_LENGTH = 1024;

export interface RoomInfo {
  roomId: string;
  roomKey: string;
}

export type CollabErrorCode =
  | "collab_invalid_base_url"
  | "collab_invalid_room_id"
  | "collab_invalid_room_key"
  | "collab_random_unavailable";

export class CollabError extends Error {
  readonly code: CollabErrorCode;

  constructor(code: CollabErrorCode) {
    super(code);
    this.name = "CollabError";
    this.code = code;
  }
}

function randomBytes(length: number): Uint8Array {
  const webCrypto = globalThis.crypto;
  if (!webCrypto || typeof webCrypto.getRandomValues !== "function") {
    throw new CollabError("collab_random_unavailable");
  }
  const bytes = new Uint8Array(length);
  webCrypto.getRandomValues(bytes);
  return bytes;
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];

    output += BASE64URL_ALPHABET.charAt(first >> 2);
    output += BASE64URL_ALPHABET.charAt(((first & 0x03) << 4) | ((second ?? 0) >> 4));
    if (second === undefined) {
      break;
    }
    output += BASE64URL_ALPHABET.charAt(((second & 0x0f) << 2) | ((third ?? 0) >> 6));
    if (third === undefined) {
      break;
    }
    output += BASE64URL_ALPHABET.charAt(third & 0x3f);
  }
  return output;
}

export function createRoomId(): string {
  return encodeBase64Url(randomBytes(ROOM_ID_BYTES));
}

export function createRoomKey(): string {
  return encodeBase64Url(randomBytes(ROOM_KEY_BYTES));
}

export function createRoom(): RoomInfo {
  return { roomId: createRoomId(), roomKey: createRoomKey() };
}

export function isRoomId(value: string): boolean {
  return ROOM_ID_PATTERN.test(value);
}

export function isRoomKey(value: string): boolean {
  return value.length <= MAX_ROOM_KEY_LENGTH && ROOM_KEY_PATTERN.test(value);
}

export function isRoomInfo(value: unknown): value is RoomInfo {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.roomId === "string" &&
    typeof candidate.roomKey === "string" &&
    isRoomId(candidate.roomId) &&
    isRoomKey(candidate.roomKey)
  );
}

export function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) {
    throw new CollabError("collab_invalid_base_url");
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new CollabError("collab_invalid_base_url");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new CollabError("collab_invalid_base_url");
  }
  if (!url.hostname) {
    throw new CollabError("collab_invalid_base_url");
  }

  return url.origin;
}

function assertRoom(room: RoomInfo): void {
  if (!isRoomId(room.roomId)) {
    throw new CollabError("collab_invalid_room_id");
  }
  if (!isRoomKey(room.roomKey)) {
    throw new CollabError("collab_invalid_room_key");
  }
}

export function buildRoomUrl(baseUrl: string, room: RoomInfo): string {
  assertRoom(room);
  const base = normalizeBaseUrl(baseUrl);
  return `${base}/r/${room.roomId}#${room.roomKey}`;
}

export function signalingUrl(baseUrl: string, roomId: string): string {
  if (!isRoomId(roomId)) {
    throw new CollabError("collab_invalid_room_id");
  }
  const base = new URL(normalizeBaseUrl(baseUrl));
  const protocol = base.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${base.host}/signal/${roomId}`;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function candidateRoom(
  roomId: string | null | undefined,
  roomKey: string | null | undefined,
): RoomInfo | null {
  if (typeof roomId !== "string" || typeof roomKey !== "string") {
    return null;
  }

  const normalizedKey = roomKey.trim();
  const normalizedId = roomId.trim();
  if (!isRoomId(normalizedId) || !isRoomKey(normalizedKey)) {
    return null;
  }
  return { roomId: normalizedId, roomKey: normalizedKey };
}

function splitCode(value: string): RoomInfo | null {
  const separator = value.indexOf(":");
  if (separator <= 0) {
    return null;
  }
  return candidateRoom(value.slice(0, separator), value.slice(separator + 1));
}

function parseCustomRoomUrl(input: string): RoomInfo | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }

  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => decode(segment));

  let roomId = "";
  let roomKey = url.hash.startsWith("#") ? decode(url.hash.slice(1)) : "";
  if (!roomKey) {
    roomKey = url.searchParams.get("key") ?? "";
  }

  if (url.hostname.toLowerCase() === "room") {
    roomId = segments[0] ?? "";
    if (!roomKey) {
      roomKey = segments[1] ?? "";
    }
  } else {
    roomId = url.hostname;
    if (!roomKey) {
      roomKey = segments[0] ?? "";
    }
  }

  if (roomId.includes(":")) {
    const combined = splitCode(roomId);
    if (combined) {
      return combined;
    }
  }
  if (!roomKey && segments.length > 0) {
    const last = segments[segments.length - 1] ?? "";
    if (last.includes(":")) {
      const combined = splitCode(last);
      if (combined) {
        return combined;
      }
    }
  }

  return candidateRoom(roomId, roomKey);
}

function parseHttpRoomUrl(input: string): RoomInfo | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }

  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => decode(segment));

  const roomIndex = segments.lastIndexOf("r");
  let roomId: string | undefined;
  if (roomIndex >= 0 && roomIndex < segments.length - 1) {
    roomId = segments[roomIndex + 1];
  } else {
    roomId = segments[segments.length - 1];
  }

  let roomKey = url.hash.startsWith("#") ? decode(url.hash.slice(1)) : "";
  if (!roomKey) {
    roomKey = url.searchParams.get("key") ?? "";
  }

  return candidateRoom(roomId, roomKey);
}

export function parseRoomInput(input: string): RoomInfo | null {
  const value = input.trim();
  if (!value) {
    return null;
  }

  if (/^sourisboard:/i.test(value)) {
    return parseCustomRoomUrl(value);
  }

  if (/^https?:\/\//i.test(value)) {
    return parseHttpRoomUrl(value);
  }

  return splitCode(value);
}

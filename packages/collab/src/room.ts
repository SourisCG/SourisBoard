const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const ROOM_ID_BYTES = 24;
const ROOM_KEY_BYTES = 32;

const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const ROOM_KEY_PATTERN = /^[A-Za-z0-9._~-]{1,1024}$/;

export const MAX_ROOM_KEY_LENGTH = 1024;
export const ROOM_RESERVATION_PATH = "/rooms";
export const ROOM_RESERVATION_TIMEOUT_MS = 5000;
export const ROOM_RESERVATION_ATTEMPTS = 3;

export interface RoomInfo {
  roomId: string;
  roomKey: string;
}

export type CollabErrorCode =
  | "collab_invalid_base_url"
  | "collab_insecure_url"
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

export type RoomReservationStatus = "reserved" | "collision" | "unavailable";

export interface RoomReservationResult {
  status: RoomReservationStatus;
}

type ReservationFetchResponse = {
  status: number;
};

type ReservationFetch = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<ReservationFetchResponse>;

export interface ReserveRoomOptions {
  timeoutMs?: number;
  fetch?: ReservationFetch;
}

export interface CreateReservedRoomResult {
  room: RoomInfo;
  reserved: boolean;
}

/**
 * Reserves a room id on the signaling worker so new rooms cannot collide.
 * Failures are non-fatal: callers can keep the locally generated id because
 * signaling does not require a reservation.
 */
export async function reserveRoomId(
  baseUrl: string,
  roomId: string,
  options: ReserveRoomOptions = {},
): Promise<RoomReservationResult> {
  if (!isRoomId(roomId)) {
    throw new CollabError("collab_invalid_room_id");
  }
  const base = normalizeBaseUrl(baseUrl);
  const fetchImpl =
    options.fetch ?? (typeof fetch === "function" ? (fetch as ReservationFetch) : null);
  if (!fetchImpl) {
    return { status: "unavailable" };
  }

  const controller =
    typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(
        () => controller.abort(),
        options.timeoutMs ?? ROOM_RESERVATION_TIMEOUT_MS,
      )
    : null;

  try {
    const response = await fetchImpl(`${base}${ROOM_RESERVATION_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId }),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (response.status === 201 || response.status === 200) {
      return { status: "reserved" };
    }
    if (response.status === 409) {
      return { status: "collision" };
    }
    return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

export async function createReservedRoom(
  baseUrl: string,
  options: ReserveRoomOptions & { attempts?: number } = {},
): Promise<CreateReservedRoomResult> {
  const attempts = Math.max(1, options.attempts ?? ROOM_RESERVATION_ATTEMPTS);
  let lastRoom: RoomInfo | null = null;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const room = createRoom();
    lastRoom = room;
    const result = await reserveRoomId(baseUrl, room.roomId, options);
    if (result.status === "reserved") {
      return { room, reserved: true };
    }
    if (result.status === "unavailable") {
      return { room, reserved: false };
    }
  }

  return { room: lastRoom ?? createRoom(), reserved: false };
}

export function isRoomId(value: string): boolean {
  return ROOM_ID_PATTERN.test(value);
}

export function isRoomKey(value: string): boolean {
  return value.length <= MAX_ROOM_KEY_LENGTH && ROOM_KEY_PATTERN.test(value);
}

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalDevHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return LOOPBACK_HOSTNAMES.has(normalized) || normalized.endsWith(".localhost");
}

function isSecureProtocol(url: URL): boolean {
  return url.protocol === "https:";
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
  if (!isSecureProtocol(url) && !isLocalDevHostname(url.hostname)) {
    throw new CollabError("collab_insecure_url");
  }
  if (url.username || url.password) {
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

export interface ParsedRoomInput {
  room: RoomInfo;
  baseUrl: string | null;
}

export type RoomInputFailureCode =
  | "collab_invalid_room_input"
  | "collab_insecure_url"
  | "collab_key_in_query"
  | "collab_invalid_room_id"
  | "collab_invalid_room_key";

export type RoomInputParseResult =
  ({ ok: true } & ParsedRoomInput) | { ok: false; code: RoomInputFailureCode };

function fragmentKey(url: URL): string {
  return url.hash.startsWith("#") ? decode(url.hash.slice(1)) : "";
}

function parseCustomRoomUrl(url: URL): RoomInputParseResult {
  if (url.searchParams.has("key")) {
    return { ok: false, code: "collab_key_in_query" };
  }

  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => decode(segment));

  let roomId = "";
  let roomKey = fragmentKey(url);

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
      return { ok: true, room: combined, baseUrl: null };
    }
  }
  if (!roomKey && segments.length > 0) {
    const last = segments[segments.length - 1] ?? "";
    if (last.includes(":")) {
      const combined = splitCode(last);
      if (combined) {
        return { ok: true, room: combined, baseUrl: null };
      }
    }
  }

  const room = candidateRoom(roomId, roomKey);
  if (!room) {
    return { ok: false, code: "collab_invalid_room_input" };
  }
  return { ok: true, room, baseUrl: null };
}

function parseHttpRoomUrl(url: URL): RoomInputParseResult {
  if (url.searchParams.has("key")) {
    return { ok: false, code: "collab_key_in_query" };
  }
  if (!isSecureProtocol(url) && !isLocalDevHostname(url.hostname)) {
    return { ok: false, code: "collab_insecure_url" };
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

  const roomKey = fragmentKey(url);
  const room = candidateRoom(roomId, roomKey);
  if (!room) {
    return { ok: false, code: "collab_invalid_room_input" };
  }

  return { ok: true, room, baseUrl: normalizeBaseUrl(url.origin) };
}

export function parseRoomInputResult(input: string): RoomInputParseResult {
  const value = input.trim();
  if (!value) {
    return { ok: false, code: "collab_invalid_room_input" };
  }

  if (/^sourisboard:/i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return { ok: false, code: "collab_invalid_room_input" };
    }
    return parseCustomRoomUrl(url);
  }

  if (/^https?:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return { ok: false, code: "collab_invalid_room_input" };
    }
    return parseHttpRoomUrl(url);
  }

  if (/^(?:wss?|ftp|file|data|javascript):/i.test(value)) {
    return { ok: false, code: "collab_insecure_url" };
  }

  const combined = splitCode(value);
  if (!combined) {
    return { ok: false, code: "collab_invalid_room_input" };
  }
  return { ok: true, room: combined, baseUrl: null };
}

export function parseRoomInput(input: string): RoomInfo | null {
  const result = parseRoomInputResult(input);
  return result.ok ? result.room : null;
}

export function roomUrlHost(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.host.toLowerCase();
  } catch {
    return null;
  }
}

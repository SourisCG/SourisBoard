export const ROOM_ID_MIN_LENGTH = 16;
export const ROOM_ID_MAX_LENGTH = 128;
export const MAX_MESSAGE_BYTES = 64 * 1024;
export const MAX_TOPICS_PER_MESSAGE = 8;
export const MAX_TOPICS_PER_CONNECTION = 8;
export const MAX_CONNECTIONS_PER_ROOM = 32;
export const PUBLISH_RATE_LIMIT = 240;
export const PUBLISH_RATE_WINDOW_MS = 10_000;
export const PING_RATE_LIMIT = 120;
export const PING_RATE_WINDOW_MS = 10_000;
export const SUBSCRIBE_RATE_LIMIT = 30;
export const SUBSCRIBE_RATE_WINDOW_MS = 10_000;
export const UNSUBSCRIBE_RATE_LIMIT = 30;
export const UNSUBSCRIBE_RATE_WINDOW_MS = 10_000;
export const SOCKET_IDLE_TIMEOUT_MS = 90_000;
export const ROOM_SWEEP_INTERVAL_MS = 30_000;
export const ROOM_IDLE_TTL_MS = 12 * 60 * 60 * 1000;
export const MAX_TOTAL_ROOMS = 1_000;
export const ROOM_REGISTRY_SWEEP_MS = 60 * 60 * 1000;
export const ROOM_REGISTRY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ROOM_RESERVATION_TTL_MS = 24 * 60 * 60 * 1000;

export type RoomReservationDecision = "reserved" | "exists";

export function evaluateRoomReservation(
  existing: unknown,
  now: number,
  ttlMs = ROOM_RESERVATION_TTL_MS,
): RoomReservationDecision {
  if (typeof existing !== "number" || !Number.isFinite(existing)) {
    return "reserved";
  }
  if (!Number.isFinite(now) || now - existing >= ttlMs) {
    return "reserved";
  }
  return "exists";
}

const ROOM_ID_PATTERN = new RegExp(
  `^[A-Za-z0-9_-]{${ROOM_ID_MIN_LENGTH},${ROOM_ID_MAX_LENGTH}}$`,
);

export function isValidRoomId(value: unknown): value is string {
  return typeof value === "string" && ROOM_ID_PATTERN.test(value);
}

export function isValidRoomTopic(topic: unknown, roomId: string): topic is string {
  return isValidRoomId(roomId) && topic === roomId;
}

export type CloseCode = 1003 | 1008 | 1009;

export type ParseFailureReason =
  "unsupported-binary" | "message-too-large" | "invalid-json" | "invalid-message";

export interface PingMessage {
  type: "ping";
}

export interface SubscribeMessage {
  type: "subscribe";
  topics: string[];
}

export interface UnsubscribeMessage {
  type: "unsubscribe";
  topics: string[];
}

export interface PublishMessage {
  type: "publish";
  topic: string;
  data: unknown;
  [key: string]: unknown;
}

export type ClientMessage =
  PingMessage | SubscribeMessage | UnsubscribeMessage | PublishMessage;

export type ParseResult =
  | { ok: true; message: ClientMessage }
  | { ok: false; code: CloseCode; reason: ParseFailureReason };

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function measureMessage(raw: unknown): number | null {
  if (typeof raw === "string") {
    return new TextEncoder().encode(raw).byteLength;
  }
  if (raw instanceof ArrayBuffer) {
    return raw.byteLength;
  }
  if (ArrayBuffer.isView(raw)) {
    return raw.byteLength;
  }
  return null;
}

function readTopics(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_TOPICS_PER_MESSAGE) {
    return null;
  }
  const topics: string[] = [];
  for (const topic of value) {
    if (
      typeof topic !== "string" ||
      topic.length === 0 ||
      topic.length > ROOM_ID_MAX_LENGTH
    ) {
      return null;
    }
    topics.push(topic);
  }
  return topics;
}

export function parseClientMessage(raw: unknown): ParseResult {
  const size = measureMessage(raw);
  if (size === null) {
    return {
      ok: false,
      code: 1003,
      reason: "unsupported-binary",
    };
  }
  if (size > MAX_MESSAGE_BYTES) {
    return { ok: false, code: 1009, reason: "message-too-large" };
  }
  if (typeof raw !== "string") {
    return {
      ok: false,
      code: 1003,
      reason: "unsupported-binary",
    };
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, code: 1003, reason: "invalid-json" };
  }

  if (!isRecord(value) || typeof value.type !== "string") {
    return { ok: false, code: 1008, reason: "invalid-message" };
  }

  switch (value.type) {
    case "ping":
      return { ok: true, message: { type: "ping" } };
    case "subscribe": {
      const topics = readTopics(value.topics);
      if (!topics) {
        return { ok: false, code: 1008, reason: "invalid-message" };
      }
      return { ok: true, message: { type: "subscribe", topics } };
    }
    case "unsubscribe": {
      const topics = readTopics(value.topics);
      if (!topics) {
        return { ok: false, code: 1008, reason: "invalid-message" };
      }
      return { ok: true, message: { type: "unsubscribe", topics } };
    }
    case "publish": {
      if (typeof value.topic !== "string" || !("data" in value)) {
        return { ok: false, code: 1008, reason: "invalid-message" };
      }
      return {
        ok: true,
        message: {
          ...value,
          type: "publish",
          topic: value.topic,
          data: value.data,
        },
      };
    }
    default:
      return { ok: false, code: 1008, reason: "invalid-message" };
  }
}

export type TopicUpdateFailure = "invalid-topic" | "too-many-topics";

export type TopicUpdate =
  | { ok: true; topics: string[] }
  | { ok: false; code: 1008; reason: TopicUpdateFailure };

export function updateSubscriptions(
  current: readonly string[],
  requested: readonly string[],
  roomId: string,
  action: "subscribe" | "unsubscribe",
): TopicUpdate {
  if (!isValidRoomId(roomId)) {
    return { ok: false, code: 1008, reason: "invalid-topic" };
  }
  if (requested.length > MAX_TOPICS_PER_CONNECTION) {
    return { ok: false, code: 1008, reason: "too-many-topics" };
  }
  for (const topic of requested) {
    if (!isValidRoomTopic(topic, roomId)) {
      return { ok: false, code: 1008, reason: "invalid-topic" };
    }
  }

  if (action === "unsubscribe") {
    return {
      ok: true,
      topics: current.filter((topic) => !requested.includes(topic)),
    };
  }

  const next = Array.from(new Set([...current, ...requested]));
  if (next.length > MAX_TOPICS_PER_CONNECTION) {
    return { ok: false, code: 1008, reason: "too-many-topics" };
  }
  return { ok: true, topics: next };
}

export interface SubscriptionClient {
  id: string;
  topics: readonly string[];
}

export function subscribersForTopic<T extends SubscriptionClient>(
  clients: readonly T[],
  topic: string,
): T[] {
  return clients.filter((client) => client.topics.includes(topic));
}

export interface PublishRateState {
  windowStart: number;
  count: number;
}

export function createPublishRateState(now: number): PublishRateState {
  return { windowStart: now, count: 0 };
}

export function consumePublishRate(
  state: PublishRateState,
  now: number,
  limit = PUBLISH_RATE_LIMIT,
  windowMs = PUBLISH_RATE_WINDOW_MS,
): { allowed: boolean; state: PublishRateState } {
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

export function consumePingRate(
  state: PublishRateState,
  now: number,
  limit = PING_RATE_LIMIT,
  windowMs = PING_RATE_WINDOW_MS,
): { allowed: boolean; state: PublishRateState } {
  return consumePublishRate(state, now, limit, windowMs);
}

export function consumeSubscribeRate(
  state: PublishRateState,
  now: number,
  limit = SUBSCRIBE_RATE_LIMIT,
  windowMs = SUBSCRIBE_RATE_WINDOW_MS,
): { allowed: boolean; state: PublishRateState } {
  return consumePublishRate(state, now, limit, windowMs);
}

export function consumeUnsubscribeRate(
  state: PublishRateState,
  now: number,
  limit = UNSUBSCRIBE_RATE_LIMIT,
  windowMs = UNSUBSCRIBE_RATE_WINDOW_MS,
): { allowed: boolean; state: PublishRateState } {
  return consumePublishRate(state, now, limit, windowMs);
}

export function isSocketIdle(
  lastActivity: number,
  now: number,
  timeoutMs = SOCKET_IDLE_TIMEOUT_MS,
): boolean {
  return !Number.isFinite(lastActivity) || now - lastActivity > timeoutMs;
}

export function buildPublishPayload(message: PublishMessage, clients: number): string {
  return JSON.stringify({ ...message, clients });
}

export function roomIdFromPath(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  return last && isValidRoomId(last) ? last : null;
}

export const MAX_SYNC_MESSAGE_BYTES = 256 * 1024;
export const SYNC_RATE_LIMIT = 30;
export const SYNC_RATE_WINDOW_MS = 1_000;

export function measureSocketMessageBytes(raw: unknown): number | null {
  return measureMessage(raw);
}

export function consumeSyncRate(
  state: PublishRateState,
  now: number,
  limit = SYNC_RATE_LIMIT,
  windowMs = SYNC_RATE_WINDOW_MS,
): { allowed: boolean; state: PublishRateState } {
  return consumePublishRate(state, now, limit, windowMs);
}

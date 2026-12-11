import {
  MAX_CONNECTIONS_PER_ROOM,
  MAX_SYNC_MESSAGE_BYTES,
  MAX_TOTAL_ROOMS,
  ROOM_IDLE_TTL_MS,
  ROOM_REGISTRY_SWEEP_MS,
  ROOM_REGISTRY_TTL_MS,
  ROOM_SWEEP_INTERVAL_MS,
  buildPublishPayload,
  consumePingRate,
  consumePublishRate,
  consumeSubscribeRate,
  consumeSyncRate,
  consumeUnsubscribeRate,
  createPublishRateState,
  evaluateRoomReservation,
  isSocketIdle,
  isValidRoomId,
  isValidRoomTopic,
  measureSocketMessageBytes,
  parseClientMessage,
  roomIdFromPath,
  subscribersForTopic,
  updateSubscriptions,
} from "./protocol";
import type { PublishRateState } from "./protocol";

export interface Env {
  SIGNAL_ROOMS: DurableObjectNamespace;
  SYNC_ROOMS?: DurableObjectNamespace;
  SIGNAL_REGISTRY?: DurableObjectNamespace;
}

interface ControlRates {
  ping: PublishRateState;
  subscribe: PublishRateState;
  unsubscribe: PublishRateState;
}

interface StoredAttachment {
  roomId: string;
  topics: string[];
  rate: PublishRateState;
  rates: ControlRates;
  joinedAt: number;
  lastActivity: number;
}

interface SyncAttachment {
  roomId: string;
  rate: PublishRateState;
  joinedAt: number;
  lastActivity: number;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function closeSocket(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    return;
  }
}

function sendText(ws: WebSocket, payload: string): void {
  try {
    ws.send(payload);
  } catch {
    closeSocket(ws, 1011, "send failed");
  }
}

function sendJson(ws: WebSocket, value: unknown): void {
  sendText(ws, JSON.stringify(value));
}

function readRate(value: unknown, fallbackNow: number): PublishRateState {
  if (
    isRecord(value) &&
    typeof value.windowStart === "number" &&
    typeof value.count === "number"
  ) {
    return { windowStart: value.windowStart, count: value.count };
  }
  return createPublishRateState(fallbackNow);
}

function readRates(value: unknown, now: number): ControlRates {
  const record = isRecord(value) ? value : {};
  return {
    ping: readRate(record.ping, now),
    subscribe: readRate(record.subscribe, now),
    unsubscribe: readRate(record.unsubscribe, now),
  };
}

function readAttachment(ws: WebSocket): StoredAttachment | null {
  const value: unknown = ws.deserializeAttachment();
  if (!isRecord(value)) {
    return null;
  }
  const roomId =
    typeof value.roomId === "string" && isValidRoomId(value.roomId)
      ? value.roomId
      : null;
  if (!roomId) {
    return null;
  }
  const topics = Array.isArray(value.topics)
    ? value.topics.filter((topic): topic is string => typeof topic === "string")
    : [];
  const joinedAt = typeof value.joinedAt === "number" ? value.joinedAt : Date.now();
  const lastActivity =
    typeof value.lastActivity === "number" ? value.lastActivity : joinedAt;
  return {
    roomId,
    topics,
    rate: readRate(value.rate, joinedAt),
    rates: readRates(value.rates, joinedAt),
    joinedAt,
    lastActivity,
  };
}

function readSyncAttachment(ws: WebSocket): SyncAttachment | null {
  const value: unknown = ws.deserializeAttachment();
  if (!isRecord(value)) {
    return null;
  }
  const roomId =
    typeof value.roomId === "string" && isValidRoomId(value.roomId)
      ? value.roomId
      : null;
  if (!roomId) {
    return null;
  }
  const joinedAt = typeof value.joinedAt === "number" ? value.joinedAt : Date.now();
  const lastActivity =
    typeof value.lastActivity === "number" ? value.lastActivity : joinedAt;
  return {
    roomId,
    rate: readRate(value.rate, joinedAt),
    joinedAt,
    lastActivity,
  };
}

function sendRaw(ws: WebSocket, payload: string | ArrayBuffer): void {
  try {
    ws.send(payload);
  } catch {
    closeSocket(ws, 1011, "send failed");
  }
}

async function hashRoomId(roomId: string): Promise<string> {
  const data = new TextEncoder().encode(roomId);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function notFound(): Response {
  return new Response(JSON.stringify({ error: "not_found" }), {
    status: 404,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function roomLimitResponse(): Response {
  return new Response(JSON.stringify({ error: "room_limit_reached" }), {
    status: 503,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "60",
    },
  });
}

const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const MAX_RESERVATION_BODY_BYTES = 4096;

async function acquireRoom(
  registry: DurableObjectNamespace,
  hashedRoomId: string,
): Promise<boolean> {
  const stub = registry.get(registry.idFromName("global"));
  const response = await stub.fetch(
    `https://registry.internal/acquire?room=${hashedRoomId}`,
    { method: "POST" },
  );
  return response.ok;
}

function invalidReservation(): Response {
  return new Response(JSON.stringify({ error: "invalid_room_id" }), {
    status: 400,
    headers: jsonHeaders,
  });
}

async function reserveRoom(request: Request, env: Env): Promise<Response> {
  if (!env.SIGNAL_REGISTRY) {
    return new Response(JSON.stringify({ error: "reservation_unavailable" }), {
      status: 503,
      headers: jsonHeaders,
    });
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_RESERVATION_BODY_BYTES) {
      return invalidReservation();
    }
    body = JSON.parse(text);
  } catch {
    return invalidReservation();
  }

  if (
    !isRecord(body) ||
    typeof body.roomId !== "string" ||
    !isValidRoomId(body.roomId)
  ) {
    return invalidReservation();
  }

  const hashedRoomId = await hashRoomId(body.roomId);
  const stub = env.SIGNAL_REGISTRY.get(env.SIGNAL_REGISTRY.idFromName("global"));
  const response = await stub.fetch(
    `https://registry.internal/reserve?room=${hashedRoomId}`,
    { method: "POST" },
  );
  const payload = await response.text();
  return new Response(payload, {
    status: response.status,
    headers: jsonHeaders,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/healthz") {
      return new Response(JSON.stringify({ ok: true, service: "sourisboard-signal" }), {
        status: 200,
        headers: jsonHeaders,
      });
    }

    if (url.pathname === "/rooms" || url.pathname === "/rooms/") {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: jsonHeaders });
      }
      if (request.method !== "POST") {
        return new Response(JSON.stringify({ error: "method_not_allowed" }), {
          status: 405,
          headers: { ...jsonHeaders, Allow: "POST, OPTIONS" },
        });
      }
      return await reserveRoom(request, env);
    }

    const syncMatch = /^\/sync\/([A-Za-z0-9_-]{16,128})\/?$/.exec(url.pathname);
    if (request.method === "GET" && syncMatch) {
      const roomId = syncMatch[1];
      if (!roomId || !isValidRoomId(roomId)) {
        return notFound();
      }
      if (!env.SYNC_ROOMS) {
        return new Response(JSON.stringify({ error: "relay_unavailable" }), {
          status: 503,
          headers: jsonHeaders,
        });
      }
      if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
        return new Response(JSON.stringify({ error: "upgrade_required" }), {
          status: 426,
          headers: {
            ...jsonHeaders,
            Upgrade: "websocket",
            "Sec-WebSocket-Version": "13",
          },
        });
      }
      const hashedRoomId = await hashRoomId(roomId);
      if (env.SIGNAL_REGISTRY) {
        const acquired = await acquireRoom(env.SIGNAL_REGISTRY, hashedRoomId);
        if (!acquired) {
          return roomLimitResponse();
        }
      }
      const stub = env.SYNC_ROOMS.get(env.SYNC_ROOMS.idFromName(hashedRoomId));
      return await stub.fetch(request);
    }

    const match = /^\/signal\/([A-Za-z0-9_-]{16,128})\/?$/.exec(url.pathname);
    if (request.method === "GET" && match) {
      const roomId = match[1];
      if (!roomId || !isValidRoomId(roomId)) {
        return notFound();
      }
      if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
        return new Response(JSON.stringify({ error: "upgrade_required" }), {
          status: 426,
          headers: {
            ...jsonHeaders,
            Upgrade: "websocket",
            "Sec-WebSocket-Version": "13",
          },
        });
      }
      const hashedRoomId = await hashRoomId(roomId);
      if (env.SIGNAL_REGISTRY) {
        const acquired = await acquireRoom(env.SIGNAL_REGISTRY, hashedRoomId);
        if (!acquired) {
          return roomLimitResponse();
        }
      }
      const stub = env.SIGNAL_ROOMS.get(env.SIGNAL_ROOMS.idFromName(hashedRoomId));
      return await stub.fetch(request);
    }

    return notFound();
  },
} satisfies ExportedHandler<Env>;

export class SignalRoom implements DurableObject {
  private readonly state: DurableObjectState;
  private readonly env: Env;

  constructor(state: DurableObjectState, env?: Env) {
    this.state = state;
    this.env = env ?? ({} as Env);
  }

  private async releaseRoom(roomId: string): Promise<void> {
    if (!this.env.SIGNAL_REGISTRY) {
      return;
    }
    try {
      const hashed = await hashRoomId(roomId);
      const stub = this.env.SIGNAL_REGISTRY.get(
        this.env.SIGNAL_REGISTRY.idFromName("global"),
      );
      await stub.fetch(`https://registry.internal/release?room=${hashed}`, {
        method: "DELETE",
      });
    } catch {}
  }

  async fetch(request: Request): Promise<Response> {
    const roomId = roomIdFromPath(new URL(request.url).pathname);
    if (!roomId) {
      return new Response("Not found", { status: 404 });
    }

    const storedRoomId = await this.state.storage.get<string>("roomId");
    if (storedRoomId && storedRoomId !== roomId) {
      return new Response("Not found", { status: 404 });
    }
    if (!storedRoomId) {
      await this.state.storage.put("roomId", roomId);
    }

    if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
      return new Response("Upgrade required", { status: 426 });
    }
    if (this.state.getWebSockets().length >= MAX_CONNECTIONS_PER_ROOM) {
      return new Response("Room is full", {
        status: 503,
        headers: { "Retry-After": "30", "Cache-Control": "no-store" },
      });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.state.acceptWebSocket(server);
    const now = Date.now();
    const attachment: StoredAttachment = {
      roomId,
      topics: [],
      rate: createPublishRateState(now),
      rates: {
        ping: createPublishRateState(now),
        subscribe: createPublishRateState(now),
        unsubscribe: createPublishRateState(now),
      },
      joinedAt: now,
      lastActivity: now,
    };
    server.serializeAttachment(attachment);
    await this.state.storage.put("expiresAt", now + ROOM_IDLE_TTL_MS);
    await this.state.storage.setAlarm(now + ROOM_SWEEP_INTERVAL_MS);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const attachment = readAttachment(ws);
    if (!attachment) {
      closeSocket(ws, 1011, "missing state");
      return;
    }

    const parsed = parseClientMessage(message);
    if (!parsed.ok) {
      closeSocket(ws, parsed.code, parsed.reason);
      return;
    }

    const now = Date.now();
    attachment.lastActivity = now;

    switch (parsed.message.type) {
      case "ping": {
        const rate = consumePingRate(attachment.rates.ping, now);
        attachment.rates.ping = rate.state;
        if (!rate.allowed) {
          closeSocket(ws, 1008, "ping rate exceeded");
          return;
        }
        ws.serializeAttachment(attachment);
        sendJson(ws, { type: "pong" });
        return;
      }
      case "subscribe":
      case "unsubscribe": {
        const rate =
          parsed.message.type === "subscribe"
            ? consumeSubscribeRate(attachment.rates.subscribe, now)
            : consumeUnsubscribeRate(attachment.rates.unsubscribe, now);
        if (parsed.message.type === "subscribe") {
          attachment.rates.subscribe = rate.state;
        } else {
          attachment.rates.unsubscribe = rate.state;
        }
        if (!rate.allowed) {
          closeSocket(ws, 1008, `${parsed.message.type} rate exceeded`);
          return;
        }
        const update = updateSubscriptions(
          attachment.topics,
          parsed.message.topics,
          attachment.roomId,
          parsed.message.type,
        );
        if (!update.ok) {
          closeSocket(ws, update.code, update.reason);
          return;
        }
        attachment.topics = update.topics;
        ws.serializeAttachment(attachment);
        return;
      }
      case "publish": {
        const rate = consumePublishRate(attachment.rate, now);
        attachment.rate = rate.state;
        if (!rate.allowed) {
          closeSocket(ws, 1008, "publish rate exceeded");
          return;
        }
        if (!isValidRoomTopic(parsed.message.topic, attachment.roomId)) {
          closeSocket(ws, 1008, "invalid topic");
          return;
        }
        ws.serializeAttachment(attachment);
        const clients = this.state.getWebSockets().map((socket, index) => {
          const socketAttachment = readAttachment(socket);
          return {
            id: String(index),
            topics: socketAttachment?.topics ?? [],
            ws: socket,
          };
        });
        const recipients = subscribersForTopic(clients, parsed.message.topic);
        const payload = buildPublishPayload(parsed.message, recipients.length);
        for (const recipient of recipients) {
          sendText(recipient.ws, payload);
        }
        return;
      }
    }
  }

  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    closeSocket(ws, 1000, "closed");
    const now = Date.now();
    await this.state.storage.put("expiresAt", now + ROOM_IDLE_TTL_MS);
    await this.state.storage.setAlarm(now + ROOM_SWEEP_INTERVAL_MS);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    closeSocket(ws, 1011, "socket error");
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    let active = 0;
    let roomId: string | null = null;

    for (const ws of this.state.getWebSockets()) {
      const attachment = readAttachment(ws);
      if (attachment) {
        roomId = attachment.roomId;
      }
      if (!attachment || isSocketIdle(attachment.lastActivity, now)) {
        closeSocket(ws, 1001, "idle timeout");
        continue;
      }
      active += 1;
    }

    const expiresAt = await this.state.storage.get<number>("expiresAt");
    if (active > 0) {
      await this.state.storage.setAlarm(now + ROOM_SWEEP_INTERVAL_MS);
      return;
    }

    const storedRoomId = roomId ?? (await this.state.storage.get<string>("roomId"));
    if (storedRoomId) {
      await this.releaseRoom(storedRoomId);
    }

    if (typeof expiresAt === "number" && now >= expiresAt) {
      await this.state.storage.deleteAll();
      return;
    }

    const next =
      typeof expiresAt === "number"
        ? Math.min(expiresAt, now + ROOM_SWEEP_INTERVAL_MS)
        : now + ROOM_SWEEP_INTERVAL_MS;
    await this.state.storage.setAlarm(next);
  }
}

export class SyncRoom implements DurableObject {
  private readonly state: DurableObjectState;
  private readonly env: Env;

  constructor(state: DurableObjectState, env?: Env) {
    this.state = state;
    this.env = env ?? ({} as Env);
  }

  private async releaseRoom(roomId: string): Promise<void> {
    if (!this.env.SIGNAL_REGISTRY) {
      return;
    }
    try {
      const hashed = await hashRoomId(roomId);
      const stub = this.env.SIGNAL_REGISTRY.get(
        this.env.SIGNAL_REGISTRY.idFromName("global"),
      );
      await stub.fetch(`https://registry.internal/release?room=${hashed}`, {
        method: "DELETE",
      });
    } catch {}
  }

  async fetch(request: Request): Promise<Response> {
    const roomId = roomIdFromPath(new URL(request.url).pathname);
    if (!roomId) {
      return new Response("Not found", { status: 404 });
    }

    const storedRoomId = await this.state.storage.get<string>("roomId");
    if (storedRoomId && storedRoomId !== roomId) {
      return new Response("Not found", { status: 404 });
    }
    if (!storedRoomId) {
      await this.state.storage.put("roomId", roomId);
    }

    if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
      return new Response("Upgrade required", { status: 426 });
    }
    if (this.state.getWebSockets().length >= MAX_CONNECTIONS_PER_ROOM) {
      return new Response("Room is full", {
        status: 503,
        headers: { "Retry-After": "30", "Cache-Control": "no-store" },
      });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.state.acceptWebSocket(server);
    const now = Date.now();
    const attachment: SyncAttachment = {
      roomId,
      rate: createPublishRateState(now),
      joinedAt: now,
      lastActivity: now,
    };
    server.serializeAttachment(attachment);
    await this.state.storage.put("expiresAt", now + ROOM_IDLE_TTL_MS);
    await this.state.storage.setAlarm(now + ROOM_SWEEP_INTERVAL_MS);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const attachment = readSyncAttachment(ws);
    if (!attachment) {
      closeSocket(ws, 1011, "missing state");
      return;
    }

    const size = measureSocketMessageBytes(message);
    if (size === null) {
      closeSocket(ws, 1003, "unsupported message");
      return;
    }
    if (size > MAX_SYNC_MESSAGE_BYTES) {
      closeSocket(ws, 1009, "message too large");
      return;
    }

    const now = Date.now();
    const rate = consumeSyncRate(attachment.rate, now);
    attachment.rate = rate.state;
    attachment.lastActivity = now;
    if (!rate.allowed) {
      closeSocket(ws, 1008, "message rate exceeded");
      return;
    }
    ws.serializeAttachment(attachment);

    for (const socket of this.state.getWebSockets()) {
      if (socket !== ws) {
        sendRaw(socket, message);
      }
    }
  }

  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    closeSocket(ws, 1000, "closed");
    const now = Date.now();
    await this.state.storage.put("expiresAt", now + ROOM_IDLE_TTL_MS);
    await this.state.storage.setAlarm(now + ROOM_SWEEP_INTERVAL_MS);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    closeSocket(ws, 1011, "socket error");
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    let active = 0;
    let roomId: string | null = null;

    for (const ws of this.state.getWebSockets()) {
      const attachment = readSyncAttachment(ws);
      if (attachment) {
        roomId = attachment.roomId;
      }
      if (!attachment || isSocketIdle(attachment.lastActivity, now)) {
        closeSocket(ws, 1001, "idle timeout");
        continue;
      }
      active += 1;
    }

    const expiresAt = await this.state.storage.get<number>("expiresAt");
    if (active > 0) {
      await this.state.storage.setAlarm(now + ROOM_SWEEP_INTERVAL_MS);
      return;
    }

    const storedRoomId = roomId ?? (await this.state.storage.get<string>("roomId"));
    if (storedRoomId) {
      await this.releaseRoom(storedRoomId);
    }

    if (typeof expiresAt === "number" && now >= expiresAt) {
      await this.state.storage.deleteAll();
      return;
    }

    const next =
      typeof expiresAt === "number"
        ? Math.min(expiresAt, now + ROOM_SWEEP_INTERVAL_MS)
        : now + ROOM_SWEEP_INTERVAL_MS;
    await this.state.storage.setAlarm(next);
  }
}

export class SignalRegistry implements DurableObject {
  private readonly state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const room = url.searchParams.get("room");
    if (!room || !/^[a-f0-9]{64}$/.test(room)) {
      return new Response(JSON.stringify({ error: "invalid_room" }), {
        status: 400,
        headers: jsonHeaders,
      });
    }

    const key = `room:${room}`;
    if (url.pathname === "/release") {
      await this.state.storage.delete(key);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: jsonHeaders,
      });
    }
    if (url.pathname === "/reserve") {
      const now = Date.now();
      const existing = await this.state.storage.get<number>(key);
      if (evaluateRoomReservation(existing, now) === "exists") {
        return new Response(JSON.stringify({ error: "room_exists" }), {
          status: 409,
          headers: jsonHeaders,
        });
      }
      if (existing === undefined) {
        const entries = await this.state.storage.list<number>({ prefix: "room:" });
        let live = entries.size;
        if (live >= MAX_TOTAL_ROOMS) {
          for (const [entryKey, value] of entries) {
            if (typeof value !== "number" || now - value > ROOM_REGISTRY_TTL_MS) {
              await this.state.storage.delete(entryKey);
              live -= 1;
            }
          }
          if (live >= MAX_TOTAL_ROOMS) {
            return roomLimitResponse();
          }
        }
      }
      await this.state.storage.put(key, now);
      await this.state.storage.setAlarm(now + ROOM_REGISTRY_SWEEP_MS);
      return new Response(JSON.stringify({ ok: true }), {
        status: 201,
        headers: jsonHeaders,
      });
    }
    if (url.pathname !== "/acquire") {
      return notFound();
    }

    const now = Date.now();
    const existing = await this.state.storage.get<number>(key);
    if (existing === undefined) {
      const entries = await this.state.storage.list<number>({ prefix: "room:" });
      let live = entries.size;
      if (live >= MAX_TOTAL_ROOMS) {
        for (const [entryKey, value] of entries) {
          if (typeof value !== "number" || now - value > ROOM_REGISTRY_TTL_MS) {
            await this.state.storage.delete(entryKey);
            live -= 1;
          }
        }
        if (live >= MAX_TOTAL_ROOMS) {
          return roomLimitResponse();
        }
      }
    }

    await this.state.storage.put(key, now);
    await this.state.storage.setAlarm(now + ROOM_REGISTRY_SWEEP_MS);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: jsonHeaders,
    });
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const entries = await this.state.storage.list<number>({ prefix: "room:" });
    let remaining = 0;
    for (const [key, value] of entries) {
      if (typeof value !== "number" || now - value > ROOM_REGISTRY_TTL_MS) {
        await this.state.storage.delete(key);
      } else {
        remaining += 1;
      }
    }
    if (remaining > 0) {
      await this.state.storage.setAlarm(now + ROOM_REGISTRY_SWEEP_MS);
    }
  }
}

import {
  MAX_CONNECTIONS_PER_ROOM,
  ROOM_IDLE_TTL_MS,
  buildPublishPayload,
  consumePublishRate,
  createPublishRateState,
  isValidRoomId,
  isValidRoomTopic,
  parseClientMessage,
  roomIdFromPath,
  subscribersForTopic,
  updateSubscriptions,
} from "./protocol";
import type { PublishRateState } from "./protocol";

export interface Env {
  SIGNAL_ROOMS: DurableObjectNamespace;
}

interface StoredAttachment {
  roomId: string;
  topics: string[];
  rate: PublishRateState;
  joinedAt: number;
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
  const rateRecord = isRecord(value.rate) ? value.rate : null;
  const rate =
    rateRecord &&
    typeof rateRecord.windowStart === "number" &&
    typeof rateRecord.count === "number"
      ? {
          windowStart: rateRecord.windowStart,
          count: rateRecord.count,
        }
      : createPublishRateState(Date.now());
  const joinedAt = typeof value.joinedAt === "number" ? value.joinedAt : Date.now();
  return { roomId, topics, rate, joinedAt };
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

const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/healthz") {
      return new Response(JSON.stringify({ ok: true, service: "sourisboard-signal" }), {
        status: 200,
        headers: jsonHeaders,
      });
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
      const stub = env.SIGNAL_ROOMS.get(
        env.SIGNAL_ROOMS.idFromName(await hashRoomId(roomId)),
      );
      return await stub.fetch(request);
    }

    return notFound();
  },
} satisfies ExportedHandler<Env>;

export class SignalRoom implements DurableObject {
  private readonly state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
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
      joinedAt: now,
    };
    server.serializeAttachment(attachment);
    await this.state.storage.setAlarm(now + ROOM_IDLE_TTL_MS);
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

    switch (parsed.message.type) {
      case "ping":
        sendJson(ws, { type: "pong" });
        return;
      case "subscribe":
      case "unsubscribe": {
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
        const rate = consumePublishRate(attachment.rate, Date.now());
        attachment.rate = rate.state;
        ws.serializeAttachment(attachment);
        if (!rate.allowed) {
          closeSocket(ws, 1008, "publish rate exceeded");
          return;
        }
        if (!isValidRoomTopic(parsed.message.topic, attachment.roomId)) {
          closeSocket(ws, 1008, "invalid topic");
          return;
        }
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
    await this.state.storage.setAlarm(Date.now() + ROOM_IDLE_TTL_MS);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    closeSocket(ws, 1011, "socket error");
  }

  async alarm(): Promise<void> {
    if (this.state.getWebSockets().length > 0) {
      await this.state.storage.setAlarm(Date.now() + ROOM_IDLE_TTL_MS);
      return;
    }
    await this.state.storage.deleteAll();
  }
}

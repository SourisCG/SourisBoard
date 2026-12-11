import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { SyncRoom } from "../src/index";
import type { Env } from "../src/index";
import {
  MAX_SYNC_MESSAGE_BYTES,
  SYNC_RATE_LIMIT,
  SYNC_RATE_WINDOW_MS,
} from "../src/protocol";

const roomId = "0123456789abcdef0123";

class MemoryStorage {
  readonly entries = new Map<string, unknown>();
  alarm: number | null = null;

  async get<T>(key: string): Promise<T | undefined> {
    return this.entries.get(key) as T | undefined;
  }

  async put<T>(key: string, value: T): Promise<void> {
    this.entries.set(key, value);
  }

  async delete(key: string): Promise<boolean> {
    return this.entries.delete(key);
  }

  async deleteAll(): Promise<void> {
    this.entries.clear();
  }

  async list<T>(options: { prefix?: string } = {}): Promise<Map<string, T>> {
    const prefix = options.prefix ?? "";
    return new Map(
      [...this.entries]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key, value as T]),
    );
  }

  async setAlarm(time: number): Promise<void> {
    this.alarm = time;
  }
}

class FakeSocket {
  readyState = 1;
  readonly sent: (string | ArrayBuffer)[] = [];
  readonly closes: { code: number; reason: string }[] = [];
  attachment: unknown = null;

  send(payload: string | ArrayBuffer): void {
    this.sent.push(payload);
  }

  close(code = 1000, reason = ""): void {
    this.readyState = 3;
    this.closes.push({ code, reason });
  }

  serializeAttachment(value: unknown): void {
    this.attachment = value;
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }
}

class FakeWebSocketPair {
  readonly 0: FakeSocket;
  readonly 1: FakeSocket;

  constructor() {
    this[0] = new FakeSocket();
    this[1] = new FakeSocket();
  }
}

class FakeResponse {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
  readonly webSocket: unknown;

  constructor(
    body?: unknown,
    init?: {
      status?: number;
      webSocket?: unknown;
      headers?: Record<string, string>;
    },
  ) {
    this.status = init?.status ?? 200;
    this.body = body;
    this.headers = init?.headers ?? {};
    this.webSocket = init?.webSocket;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

interface RoomHarness {
  room: SyncRoom;
  storage: MemoryStorage;
  sockets: FakeSocket[];
  state: DurableObjectState;
}

function attachSocket(
  socket: FakeSocket,
  overrides: Partial<{
    roomId: string;
    joinedAt: number;
    lastActivity: number;
    rate: { windowStart: number; count: number };
  }> = {},
): void {
  const now = Date.now();
  socket.serializeAttachment({
    roomId: overrides.roomId ?? roomId,
    rate: overrides.rate ?? { windowStart: now, count: 0 },
    joinedAt: overrides.joinedAt ?? now,
    lastActivity: overrides.lastActivity ?? now,
  });
}

function createRoom(sockets: FakeSocket[] = []): RoomHarness {
  const storage = new MemoryStorage();
  const state = {
    storage,
    getWebSockets: () => sockets,
    acceptWebSocket: (socket: FakeSocket) => {
      sockets.push(socket);
    },
    setAlarm: (time: number) => storage.setAlarm(time),
  } as unknown as DurableObjectState;
  return { room: new SyncRoom(state, {} as Env), storage, sockets, state };
}

function upgradeRequest(path = `/sync/${roomId}`): Request {
  return new Request(`https://signal.example.com${path}`, {
    headers: { Upgrade: "websocket" },
  });
}

function createNamespace(
  handler: (request: RequestInfo | URL) => Promise<Response>,
): DurableObjectNamespace {
  return {
    idFromName: (name: string) => name,
    get: () => ({ fetch: handler }),
  } as unknown as DurableObjectNamespace;
}

describe("GET /sync/:roomId", () => {
  it("forwards an upgraded request to the SyncRoom object", async () => {
    let forwarded = "";
    const env = {
      SIGNAL_ROOMS: createNamespace(async () => new Response("unused")),
      SYNC_ROOMS: createNamespace(async (request) => {
        forwarded =
          typeof request === "string"
            ? request
            : request instanceof URL
              ? request.toString()
              : request.url;
        return new Response("accepted");
      }),
    } as unknown as Env;

    const response = await worker.fetch(upgradeRequest(), env);
    expect(response.status).toBe(200);
    expect(forwarded).toContain(`/sync/${roomId}`);
  });

  it("rejects non-upgrade requests and invalid room ids", async () => {
    const env = {
      SIGNAL_ROOMS: createNamespace(async () => new Response("unused")),
      SYNC_ROOMS: createNamespace(async () => new Response("accepted")),
    } as unknown as Env;

    const plain = await worker.fetch(
      new Request(`https://signal.example.com/sync/${roomId}`),
      env,
    );
    expect(plain.status).toBe(426);

    const short = await worker.fetch(
      new Request("https://signal.example.com/sync/short", {
        headers: { Upgrade: "websocket" },
      }),
      env,
    );
    expect(short.status).toBe(404);
  });

  it("reports the relay as unavailable without a binding", async () => {
    const env = {
      SIGNAL_ROOMS: createNamespace(async () => new Response("unused")),
    } as unknown as Env;
    const response = await worker.fetch(upgradeRequest(), env);
    expect(response.status).toBe(503);
  });
});

describe("SyncRoom fan-out", () => {
  it("broadcasts text and binary frames to every other socket", async () => {
    const sender = new FakeSocket();
    const first = new FakeSocket();
    const second = new FakeSocket();
    for (const socket of [sender, first, second]) {
      attachSocket(socket);
    }
    const { room } = createRoom([sender, first, second]);

    await room.webSocketMessage(sender as unknown as WebSocket, "hello");
    const binary = new Uint8Array([1, 2, 3]).buffer;
    await room.webSocketMessage(sender as unknown as WebSocket, binary);

    expect(sender.sent).toEqual([]);
    expect(first.sent).toEqual(["hello", binary]);
    expect(second.sent).toEqual(["hello", binary]);
  });

  it("closes oversized frames with 1009", async () => {
    const sender = new FakeSocket();
    attachSocket(sender);
    const { room } = createRoom([sender]);

    await room.webSocketMessage(
      sender as unknown as WebSocket,
      new ArrayBuffer(MAX_SYNC_MESSAGE_BYTES + 1),
    );
    expect(sender.closes).toEqual([
      { code: 1009, reason: "message too large" },
    ]);
  });

  it("closes sockets that exceed the per-second message rate", async () => {
    const sender = new FakeSocket();
    attachSocket(sender, {
      rate: { windowStart: Date.now(), count: SYNC_RATE_LIMIT },
    });
    const { room } = createRoom([sender]);

    await room.webSocketMessage(sender as unknown as WebSocket, "too much");
    expect(sender.closes).toEqual([
      { code: 1008, reason: "message rate exceeded" },
    ]);
    expect(sender.sent).toEqual([]);
  });

  it("allows messages within the rate window", async () => {
    const sender = new FakeSocket();
    const recipient = new FakeSocket();
    attachSocket(sender, {
      rate: { windowStart: Date.now(), count: SYNC_RATE_LIMIT - 1 },
    });
    attachSocket(recipient);
    const { room } = createRoom([sender, recipient]);

    await room.webSocketMessage(sender as unknown as WebSocket, "ok");
    expect(recipient.sent).toEqual(["ok"]);
    expect(sender.closes).toEqual([]);
  });

  it("closes sockets without attachment state", async () => {
    const sender = new FakeSocket();
    const { room } = createRoom([sender]);

    await room.webSocketMessage(sender as unknown as WebSocket, "hello");
    expect(sender.closes).toEqual([{ code: 1011, reason: "missing state" }]);
  });

  it("enforces the connection cap and accepts hibernatable sockets", async () => {
    vi.stubGlobal("WebSocketPair", FakeWebSocketPair);
    vi.stubGlobal("Response", FakeResponse);

    const sockets: FakeSocket[] = [];
    for (let index = 0; index < 32; index += 1) {
      const socket = new FakeSocket();
      attachSocket(socket);
      sockets.push(socket);
    }
    const full = createRoom(sockets);
    const rejected = await full.room.fetch(upgradeRequest());
    expect(rejected.status).toBe(503);
    expect(rejected.body).toBe("Room is full");

    const empty = createRoom([]);
    const accepted = await empty.room.fetch(upgradeRequest());
    expect(accepted.status).toBe(101);
    expect(empty.sockets).toHaveLength(1);
    expect(empty.storage.entries.get("roomId")).toBe(roomId);
  });

  it("closes idle sockets during the alarm sweep", async () => {
    const idle = new FakeSocket();
    const active = new FakeSocket();
    attachSocket(idle, { lastActivity: Date.now() - 10 * 60_000 });
    attachSocket(active);
    const { room, storage } = createRoom([idle, active]);
    storage.entries.set("expiresAt", Date.now() + 60 * 60_000);

    await room.alarm();
    expect(idle.closes).toEqual([{ code: 1001, reason: "idle timeout" }]);
    expect(active.closes).toEqual([]);
    expect(storage.alarm).toBeGreaterThan(Date.now());
  });
});

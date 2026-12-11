import { describe, expect, it } from "vitest";
import worker, { SignalRegistry } from "../src/index";
import type { Env } from "../src/index";
import { ROOM_RESERVATION_TTL_MS } from "../src/protocol";

const roomId = "0123456789abcdef0123";

function requestUrl(request: RequestInfo | URL): string {
  if (typeof request === "string") {
    return request;
  }
  if (request instanceof URL) {
    return request.toString();
  }
  return request.url;
}

function createRegistryNamespace(
  handler: (request: RequestInfo | URL) => Promise<Response>,
): DurableObjectNamespace {
  return {
    idFromName: (name: string) => name,
    get: () => ({ fetch: handler }),
  } as unknown as DurableObjectNamespace;
}

function createEnv(handler: (request: RequestInfo | URL) => Promise<Response>): Env {
  return {
    SIGNAL_ROOMS: createRegistryNamespace(
      async () => new Response("unused", { status: 200 }),
    ),
    SIGNAL_REGISTRY: createRegistryNamespace(handler),
  };
}

function reservationRequest(body: unknown): Request {
  return new Request("https://signal.example.com/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /rooms", () => {
  it("forwards a valid reservation to the registry", async () => {
    let requested = "";
    const env = createEnv(async (request) => {
      requested = requestUrl(request);
      return new Response(JSON.stringify({ ok: true }), { status: 201 });
    });

    const response = await worker.fetch(reservationRequest({ roomId }), env);

    expect(response.status).toBe(201);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(requested).toMatch(
      /^https:\/\/registry\.internal\/reserve\?room=[a-f0-9]{64}$/,
    );
  });

  it("relays collisions as 409", async () => {
    const env = createEnv(
      async () =>
        new Response(JSON.stringify({ error: "room_exists" }), { status: 409 }),
    );

    const response = await worker.fetch(reservationRequest({ roomId }), env);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "room_exists" });
  });

  it("rejects malformed or invalid room ids", async () => {
    const env = createEnv(
      async () => new Response(JSON.stringify({ ok: true }), { status: 201 }),
    );

    expect((await worker.fetch(reservationRequest("{"), env)).status).toBe(400);
    expect(
      (await worker.fetch(reservationRequest({ roomId: "short" }), env)).status,
    ).toBe(400);
    expect((await worker.fetch(reservationRequest({ roomId: 42 }), env)).status).toBe(
      400,
    );
  });

  it("answers preflight requests and rejects other methods", async () => {
    const env = createEnv(
      async () => new Response(JSON.stringify({ ok: true }), { status: 201 }),
    );

    const preflight = await worker.fetch(
      new Request("https://signal.example.com/rooms", { method: "OPTIONS" }),
      env,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Methods")).toContain("POST");

    const get = await worker.fetch(
      new Request("https://signal.example.com/rooms", { method: "GET" }),
      env,
    );
    expect(get.status).toBe(405);
  });

  it("reports reservations as unavailable without a registry binding", async () => {
    const env = {
      SIGNAL_ROOMS: createRegistryNamespace(
        async () => new Response("unused", { status: 200 }),
      ),
    } as Env;

    const response = await worker.fetch(reservationRequest({ roomId }), env);
    expect(response.status).toBe(503);
  });
});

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

function createRegistry(): {
  registry: SignalRegistry;
  storage: MemoryStorage;
} {
  const storage = new MemoryStorage();
  const state = {
    storage,
    getWebSockets: () => [],
  } as unknown as DurableObjectState;
  return { registry: new SignalRegistry(state), storage };
}

const hashedRoom = "a".repeat(64);
const reserveUrl = `https://registry.internal/reserve?room=${hashedRoom}`;

describe("SignalRegistry reservations", () => {
  it("reserves once and returns 409 while the reservation is live", async () => {
    const { registry } = createRegistry();

    const first = await registry.fetch(new Request(reserveUrl, { method: "POST" }));
    expect(first.status).toBe(201);

    const second = await registry.fetch(new Request(reserveUrl, { method: "POST" }));
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "room_exists" });
  });

  it("reuses expired reservations", async () => {
    const { registry, storage } = createRegistry();
    storage.entries.set(`room:${hashedRoom}`, Date.now() - ROOM_RESERVATION_TTL_MS - 1);

    const response = await registry.fetch(new Request(reserveUrl, { method: "POST" }));
    expect(response.status).toBe(201);
  });

  it("rejects invalid registry keys", async () => {
    const { registry } = createRegistry();

    const response = await registry.fetch(
      new Request("https://registry.internal/reserve?room=short", {
        method: "POST",
      }),
    );
    expect(response.status).toBe(400);
  });
});

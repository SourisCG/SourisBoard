import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { CollabSession } from "./session";
import { createCollabSession } from "./session";

const ywebrtc = vi.hoisted(() => ({
  providers: [] as unknown[],
  nextConnection: null as { connected?: boolean; readyState?: number } | null,
}));

vi.mock("y-webrtc", () => {
  type Listener = (...args: unknown[]) => void;

  class EventTargetLike {
    private readonly listeners = new Map<string, Set<Listener>>();

    on(name: string, listener: Listener): void {
      let handlers = this.listeners.get(name);
      if (!handlers) {
        handlers = new Set();
        this.listeners.set(name, handlers);
      }
      handlers.add(listener);
    }

    off(name: string, listener: Listener): void {
      this.listeners.get(name)?.delete(listener);
    }

    emit(name: string, ...args: unknown[]): void {
      const handlers = this.listeners.get(name);
      if (!handlers) {
        return;
      }
      for (const handler of [...handlers]) {
        handler(...args);
      }
    }
  }

  class FakeSocket {
    readyState: number;
    readonly sent: string[] = [];
    private readonly listeners = new Map<string, Set<() => void>>();

    constructor(readyState = 0) {
      this.readyState = readyState;
    }

    addEventListener(type: string, listener: () => void): void {
      let handlers = this.listeners.get(type);
      if (!handlers) {
        handlers = new Set();
        this.listeners.set(type, handlers);
      }
      handlers.add(listener);
    }

    removeEventListener(type: string, listener: () => void): void {
      this.listeners.get(type)?.delete(listener);
    }

    send(data: string): void {
      this.sent.push(data);
    }

    dispatch(type: string): void {
      for (const handler of [...(this.listeners.get(type) ?? [])]) {
        handler();
      }
    }
  }

  class FakeSignalingConn extends EventTargetLike {
    url = "wss://collab.example.com/signal/room";
    connected = false;
    connecting = false;
    ws: FakeSocket;
    respondToPing = true;

    constructor(options: { connected?: boolean; readyState?: number } | null) {
      super();
      const connected = options?.connected === true;
      const readyState = options?.readyState ?? (connected ? 1 : 0);
      this.connected = connected;
      this.connecting = !connected;
      this.ws = new FakeSocket(readyState);
    }

    send(message: unknown): void {
      if (
        this.respondToPing &&
        typeof message === "object" &&
        message !== null &&
        (message as { type?: unknown }).type === "ping"
      ) {
        queueMicrotask(() => this.emit("message", { type: "pong" }));
      }
    }

    open(): void {
      this.ws.readyState = 1;
      this.connected = true;
      this.connecting = false;
      this.emit("connect", { type: "connect" });
    }

    close(): void {
      this.ws.readyState = 3;
      this.connected = false;
      this.connecting = false;
      this.emit("disconnect", { type: "disconnect" });
    }

    fail(): void {
      this.ws.readyState = 3;
      this.connected = false;
      this.connecting = false;
      this.ws.dispatch("error");
      this.emit("disconnect", { type: "disconnect" });
    }
  }

  class FakeAwareness {
    clientID = 1;
    readonly states = new Map<number, Record<string, unknown>>();

    setLocalStateField(field: string, value: unknown): void {
      const state = this.states.get(this.clientID) ?? {};
      state[field] = value;
      this.states.set(this.clientID, state);
    }

    setLocalState(state: unknown): void {
      if (state === null) {
        this.states.delete(this.clientID);
      } else if (typeof state === "object" && state !== null) {
        this.states.set(this.clientID, state as Record<string, unknown>);
      }
    }

    getStates(): Map<number, Record<string, unknown>> {
      return this.states;
    }

    on(): void {}

    off(): void {}
  }

  class FakeWebrtcProvider extends EventTargetLike {
    readonly roomName: string;
    readonly doc: unknown;
    readonly options: Record<string, unknown>;
    readonly awareness = new FakeAwareness();
    readonly signalingConns: FakeSignalingConn[];
    shouldConnect = false;

    constructor(roomName: string, doc: unknown, options: Record<string, unknown>) {
      super();
      this.roomName = roomName;
      this.doc = doc;
      this.options = options;
      this.signalingConns = [new FakeSignalingConn(ywebrtc.nextConnection)];
      ywebrtc.providers.push(this);
    }

    connect(): void {
      this.shouldConnect = true;
    }

    disconnect(): void {
      this.shouldConnect = false;
    }

    destroy(): void {}
  }

  return { WebrtcProvider: FakeWebrtcProvider };
});

interface FakeSocketLike {
  readyState: number;
  sent: string[];
  dispatch: (type: string) => void;
}

interface FakeConnectionLike {
  connected: boolean;
  connecting: boolean;
  ws: FakeSocketLike;
  respondToPing: boolean;
  open: () => void;
  close: () => void;
  fail: () => void;
}

interface FakeProviderLike {
  roomName: string;
  options: Record<string, unknown>;
  signalingConns: FakeConnectionLike[];
  emit: (name: string, ...args: unknown[]) => void;
}

const room = {
  roomId: "0123456789abcdef0123",
  roomKey: "room-key-secret",
};

const user = { name: "Alice", color: "#ff0000" };

let sessions: CollabSession[] = [];

function createSession(
  overrides: Partial<Parameters<typeof createCollabSession>[0]> = {},
): CollabSession {
  const session = createCollabSession({
    room,
    baseUrl: "https://collab.example.com",
    doc: new Y.Doc(),
    user,
    ...overrides,
  });
  sessions.push(session);
  return session;
}

function lastProvider(): FakeProviderLike {
  const provider = ywebrtc.providers[ywebrtc.providers.length - 1];
  if (!provider) {
    throw new Error("provider was not created");
  }
  return provider as unknown as FakeProviderLike;
}

function lastConnection(): FakeConnectionLike {
  const connection = lastProvider().signalingConns[0];
  if (!connection) {
    throw new Error("signaling connection was not created");
  }
  return connection;
}

afterEach(() => {
  for (const session of sessions) {
    session.destroy();
  }
  sessions = [];
  ywebrtc.providers = [];
  ywebrtc.nextConnection = null;
});

describe("collab session signaling status", () => {
  it("detects an already-open shared signaling socket", () => {
    ywebrtc.nextConnection = { connected: true, readyState: 1 };
    const session = createSession();

    expect(session.status).toBe("connected");
    expect(session.diagnostics.signaling).toBe("connected");
    expect(session.diagnostics.peers).toEqual({ webrtcPeers: [], bcPeers: [] });
  });

  it("transitions connecting -> connected -> offline on socket events", () => {
    const statuses: string[] = [];
    const session = createSession({
      onStatus: (status) => statuses.push(status),
    });

    expect(session.status).toBe("connecting");
    const connection = lastConnection();
    connection.open();
    expect(session.status).toBe("connected");
    expect(session.diagnostics.signaling).toBe("connected");

    connection.close();
    expect(session.status).toBe("offline");
    expect(session.diagnostics.signaling).toBe("offline");
    expect(statuses).toEqual(["connecting", "connected", "offline"]);
  });

  it("connects from the raw WebSocket open event even if connect was missed", () => {
    const session = createSession();
    const connection = lastConnection();

    connection.ws.readyState = 1;
    connection.ws.dispatch("open");
    expect(session.status).toBe("connected");

    connection.ws.readyState = 3;
    connection.connecting = false;
    connection.ws.dispatch("close");
    expect(session.status).toBe("offline");
  });

  it("distinguishes a signaling error from a clean close", () => {
    const session = createSession();
    const connection = lastConnection();

    connection.fail();
    expect(session.status).toBe("offline");
    expect(session.diagnostics.signaling).toBe("error");
    expect(session.diagnostics.error).toBe("signaling_socket_error");

    connection.open();
    expect(session.status).toBe("connected");
    expect(session.diagnostics.signaling).toBe("connected");
    expect(session.diagnostics.error).toBeNull();
  });

  it("reacts to window offline and online events", () => {
    const session = createSession();
    const connection = lastConnection();
    connection.open();
    expect(session.status).toBe("connected");

    window.dispatchEvent(new Event("offline"));
    expect(session.status).toBe("offline");
    expect(session.diagnostics.online).toBe(false);

    window.dispatchEvent(new Event("online"));
    expect(session.status).toBe("connected");
    expect(session.diagnostics.online).toBe(true);
  });

  it("reports peers and synced state without marking signaling offline", () => {
    const peers: unknown[] = [];
    const session = createSession({
      onPeers: (next) => peers.push(next),
    });
    const provider = lastProvider();
    const connection = lastConnection();
    connection.open();

    provider.emit("peers", {
      added: ["peer-a"],
      removed: [],
      webrtcPeers: ["peer-a"],
      bcPeers: ["tab-b"],
    });
    provider.emit("synced", { synced: true });

    expect(peers).toContainEqual({ webrtcPeers: ["peer-a"], bcPeers: ["tab-b"] });
    expect(session.diagnostics.peers).toEqual({
      webrtcPeers: ["peer-a"],
      bcPeers: ["tab-b"],
    });
    expect(session.synced).toBe(true);
    expect(session.diagnostics.synced).toBe(true);
    expect(session.status).toBe("connected");
  });

  it("invokes option callbacks with initial and later values", () => {
    const onStatus = vi.fn();
    const onSynced = vi.fn();
    const onPeers = vi.fn();
    const onDiagnostics = vi.fn();
    const session = createSession({ onStatus, onSynced, onPeers, onDiagnostics });

    expect(onStatus).toHaveBeenCalledWith("connecting");
    expect(onSynced).toHaveBeenCalledWith(false);
    expect(onPeers).toHaveBeenCalledWith({ webrtcPeers: [], bcPeers: [] });
    expect(onDiagnostics).toHaveBeenCalledWith(
      expect.objectContaining({ signaling: "connecting" }),
    );

    lastConnection().open();
    lastProvider().emit("synced", { synced: true });

    expect(onStatus).toHaveBeenLastCalledWith("connected");
    expect(onSynced).toHaveBeenLastCalledWith(true);
    expect(onDiagnostics).toHaveBeenLastCalledWith(
      expect.objectContaining({ signaling: "connected", synced: true }),
    );
  });
});

describe("collab session signaling diagnostics", () => {
  it("passes the room id and key to the provider as name and password", () => {
    createSession();
    const provider = lastProvider();

    expect(provider.roomName).toBe(room.roomId);
    expect(provider.options.password).toBe(room.roomKey);
    expect(provider.options.signaling).toEqual([
      `wss://collab.example.com/signal/${room.roomId}`,
    ]);
  });

  it("pings an open signaling socket and reports latency", async () => {
    const session = createSession();
    const connection = lastConnection();
    connection.open();

    const result = await session.testSignaling(1000);
    expect(result.ok).toBe(true);
    expect(result.state).toBe("connected");
    expect(typeof result.latencyMs).toBe("number");
  });

  it("fails the signaling test when the socket is not open", async () => {
    const session = createSession();

    const result = await session.testSignaling(10);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("signaling_not_open");
  });

  it("does not include the room key in diagnostics", () => {
    const session = createSession();
    const serialized = JSON.stringify(session.diagnostics);

    expect(serialized).not.toContain(room.roomKey);
    expect(serialized).toContain(room.roomId);
  });
});

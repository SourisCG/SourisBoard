import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import * as encoding from "lib0/encoding";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import type { CollabSession } from "../src/session";
import { createCollabSession } from "../src/session";
import {
  RELAY_MESSAGE_SYNC,
  deriveRelayKey,
  encodeRelayAppPayload,
  encryptRelayFrame,
} from "../src/relay";
import type { RelaySocketEvent } from "../src/relay";

const cryptoImpl = webcrypto as unknown as Crypto;

class FakeSocket {
  static instances: FakeSocket[] = [];

  readyState = 0;
  binaryType = "arraybuffer";
  readonly url: string;
  readonly sent: (string | ArrayBuffer | Uint8Array)[] = [];
  closed: { code?: number; reason?: string } | null = null;
  private readonly listeners = new Map<
    string,
    Set<(event: RelaySocketEvent) => void>
  >();

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }

  addEventListener(
    type: "open" | "close" | "error" | "message",
    listener: (event: RelaySocketEvent) => void,
  ): void {
    let handlers = this.listeners.get(type);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(type, handlers);
    }
    handlers.add(listener);
  }

  removeEventListener(
    type: "open" | "close" | "error" | "message",
    listener: (event: RelaySocketEvent) => void,
  ): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string | ArrayBuffer | Uint8Array): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
    this.readyState = 3;
  }

  dispatch(type: "open" | "close" | "error" | "message", event: RelaySocketEvent = {}) {
    for (const handler of [...(this.listeners.get(type) ?? [])]) {
      handler(event);
    }
  }

  open(): void {
    this.readyState = 1;
    this.dispatch("open");
  }
}

const room = {
  roomId: "0123456789abcdef0123",
  roomKey: "room-key-secret",
};

const user = { name: "Alice", color: "#ff0000" };

let sessions: CollabSession[] = [];

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error("waitFor timeout");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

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

function lastSocket(): FakeSocket {
  const socket = FakeSocket.instances[FakeSocket.instances.length - 1];
  if (!socket) {
    throw new Error("socket was not created");
  }
  return socket;
}

function encodedSyncStep1(doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep1(encoder, doc);
  return encoding.toUint8Array(encoder);
}

beforeEach(() => {
  FakeSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("crypto", cryptoImpl);
});

afterEach(() => {
  for (const session of sessions) {
    session.destroy();
  }
  sessions = [];
  vi.unstubAllGlobals();
});

describe("collab relay session", () => {
  it("uses the websocket relay URL and never includes the room key", async () => {
    const session = createSession();
    await waitFor(() => FakeSocket.instances.length === 1);

    expect(lastSocket().url).toBe(
      `wss://collab.example.com/sync/${room.roomId}`,
    );
    expect(lastSocket().url).not.toContain(room.roomKey);
    expect(session.diagnostics.relayUrl).toBe(lastSocket().url);
    expect(JSON.stringify(session.diagnostics)).not.toContain(room.roomKey);
    expect(JSON.stringify(session.diagnostics)).toContain(room.roomId);
  });

  it("transitions connecting -> connected -> offline with the relay socket", async () => {
    const statuses: string[] = [];
    const session = createSession({
      onStatus: (status) => statuses.push(status),
    });
    await waitFor(() => FakeSocket.instances.length === 1);
    expect(session.status).toBe("connecting");
    expect(session.diagnostics.relay).toBe("connecting");

    const socket = lastSocket();
    socket.open();
    await waitFor(() => session.status === "connected");
    expect(session.diagnostics.relay).toBe("connected");

    socket.readyState = 3;
    socket.dispatch("close");
    await waitFor(() => session.status === "offline");
    expect(session.diagnostics.relay).toBe("offline");
    expect(statuses).toContain("connecting");
    expect(statuses).toContain("connected");
    expect(statuses).toContain("offline");
  });

  it("marks the document synced after receiving a sync step from a peer", async () => {
    const onSynced = vi.fn();
    const session = createSession({ onSynced });
    await waitFor(() => FakeSocket.instances.length === 1);
    const socket = lastSocket();
    socket.open();
    await waitFor(() => session.status === "connected");

    const remoteDoc = new Y.Doc();
    const key = await deriveRelayKey(room.roomKey, room.roomId, {
      crypto: cryptoImpl,
    });
    const frame = await encryptRelayFrame(
      key,
      encodeRelayAppPayload(RELAY_MESSAGE_SYNC, encodedSyncStep1(remoteDoc)),
      room.roomId,
      { crypto: cryptoImpl },
    );
    socket.dispatch("message", { data: frame });

    await waitFor(() => session.synced);
    expect(session.diagnostics.synced).toBe(true);
    expect(onSynced).toHaveBeenLastCalledWith(true);
    remoteDoc.destroy();
  });

  it("keeps diagnostics free of the room key and reports peers", async () => {
    const session = createSession();
    await waitFor(() => FakeSocket.instances.length === 1);
    const socket = lastSocket();
    socket.open();
    await waitFor(() => session.status === "connected");

    expect(session.diagnostics.peers).toEqual({ relayPeers: [] });
    expect(session.diagnostics.error).toBeNull();
    expect(session.diagnostics.online).toBe(true);
    expect(JSON.stringify(session.diagnostics)).not.toContain(room.roomKey);
  });

  it("reports relay availability through the signaling test alias", async () => {
    const session = createSession();
    await waitFor(() => FakeSocket.instances.length === 1);
    const pending = session.testSignaling(1_000);
    lastSocket().open();
    const result = await pending;
    expect(result.ok).toBe(true);
    expect(result.state).toBe("connected");
    expect(typeof result.latencyMs).toBe("number");
  });

  it("invokes option callbacks with initial values", async () => {
    const onStatus = vi.fn();
    const onSynced = vi.fn();
    const onPeers = vi.fn();
    const onDiagnostics = vi.fn();
    createSession({ onStatus, onSynced, onPeers, onDiagnostics });

    expect(onStatus).toHaveBeenCalledWith("connecting");
    expect(onSynced).toHaveBeenCalledWith(false);
    expect(onPeers).toHaveBeenCalledWith({ relayPeers: [] });
    expect(onDiagnostics).toHaveBeenCalledWith(
      expect.objectContaining({ relay: "connecting" }),
    );
  });

  it("reacts to window offline and online events", async () => {
    const session = createSession();
    await waitFor(() => FakeSocket.instances.length === 1);
    const socket = lastSocket();
    socket.open();
    await waitFor(() => session.status === "connected");

    window.dispatchEvent(new Event("offline"));
    expect(session.status).toBe("offline");
    expect(session.diagnostics.online).toBe(false);

    window.dispatchEvent(new Event("online"));
    await waitFor(() => session.status !== "offline");
    expect(session.diagnostics.online).toBe(true);
  });
});

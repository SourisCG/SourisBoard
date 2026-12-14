import { afterEach, describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import {
  MAX_RELAY_MESSAGE_BYTES,
  MAX_RELAY_PLAINTEXT_BYTES,
  RELAY_FRAME_HEADER_BYTES,
  RELAY_FRAME_VERSION,
  RELAY_MESSAGE_AWARENESS,
  RELAY_MESSAGE_SYNC,
  RelayProvider,
  decryptRelayFrame,
  deriveRelayKey,
  encodeRelayAppPayload,
  encryptRelayFrame,
  parseRelayFrame,
  relayUrl,
} from "../src/relay";
import type { RelaySocketEvent, RelaySocketLike } from "../src/relay";

const cryptoImpl = webcrypto as unknown as Crypto;
const roomId = "0123456789abcdef0123";
const roomKey = "room-key-secret";
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

class FakeSocket implements RelaySocketLike {
  readyState = 0;
  binaryType = "arraybuffer";
  readonly sent: (string | ArrayBuffer | Uint8Array)[] = [];
  closed: { code?: number; reason?: string } | null = null;
  private readonly listeners = new Map<
    string,
    Set<(event: RelaySocketEvent) => void>
  >();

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

  message(data: Uint8Array): void {
    this.dispatch("message", { data });
  }
}

function bytesOf(data: string | ArrayBuffer | Uint8Array): Uint8Array {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  return textEncoder.encode(data);
}

function encodedSyncStep2(doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep2(encoder, doc);
  return encoding.toUint8Array(encoder);
}

function frameFor(key: CryptoKey, payload: Uint8Array): Promise<Uint8Array> {
  return encryptRelayFrame(key, payload, roomId, { crypto: cryptoImpl });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error("waitFor timeout");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function waitForSettled(
  read: () => number,
  quietMs = 200,
  timeoutMs = 5_000,
): Promise<number> {
  const startedAt = Date.now();
  let last = read();
  let lastChangedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const current = read();
    if (current !== last) {
      last = current;
      lastChangedAt = Date.now();
    } else if (Date.now() - lastChangedAt >= quietMs) {
      return current;
    }
  }
  return read();
}

function decodeRelayAppFrame(
  plaintext: Uint8Array,
): { messageType: number; payload: Uint8Array } | null {
  const decoder = decoding.createDecoder(plaintext);
  const envelope = decoding.readVarUint(decoder);
  if (envelope !== 0) {
    return null;
  }
  return {
    messageType: decoding.readVarUint(decoder),
    payload: decoding.readTailAsUint8Array(decoder),
  };
}

const activeProviders = new Set<RelayProvider>();

afterEach(() => {
  for (const provider of activeProviders) {
    try {
      provider.destroy();
    } catch {}
  }
  activeProviders.clear();
});

describe("relay URL", () => {
  it("uses wss for https and ws only for localhost", () => {
    expect(relayUrl("https://collab.example.com", roomId)).toBe(
      `wss://collab.example.com/sync/${roomId}`,
    );
    expect(relayUrl("http://localhost:8787", roomId)).toBe(
      `ws://localhost:8787/sync/${roomId}`,
    );
    expect(relayUrl("https://collab.example.com", roomId)).not.toContain(roomKey);
  });
});

describe("relay cryptography", () => {
  it("encrypts and decrypts a payload with the room key", async () => {
    const key = await deriveRelayKey(roomKey, roomId, { crypto: cryptoImpl });
    const plaintext = textEncoder.encode("collaboration payload");
    const frame = await frameFor(key, plaintext);

    expect(frame[0]).toBe(RELAY_FRAME_VERSION);
    expect(frame.byteLength).toBe(RELAY_FRAME_HEADER_BYTES + plaintext.byteLength + 16);

    const parsed = parseRelayFrame(frame);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(RELAY_FRAME_VERSION);
    expect(parsed?.iv.byteLength).toBe(12);

    const decrypted = await decryptRelayFrame(key, frame, roomId, {
      crypto: cryptoImpl,
    });
    expect(textDecoder.decode(decrypted)).toBe("collaboration payload");
  });

  it("uses a fresh IV for every frame", async () => {
    const key = await deriveRelayKey(roomKey, roomId, { crypto: cryptoImpl });
    const plaintext = textEncoder.encode("same payload");
    const first = await frameFor(key, plaintext);
    const second = await frameFor(key, plaintext);
    expect(first).not.toEqual(second);
    expect(parseRelayFrame(first)?.iv).not.toEqual(parseRelayFrame(second)?.iv);
  });

  it("rejects frames for another room key or a tampered header", async () => {
    const key = await deriveRelayKey(roomKey, roomId, { crypto: cryptoImpl });
    const wrongKey = await deriveRelayKey("other-key", roomId, {
      crypto: cryptoImpl,
    });
    const frame = await frameFor(key, textEncoder.encode("secret"));
    await expect(
      decryptRelayFrame(wrongKey, frame, roomId, { crypto: cryptoImpl }),
    ).rejects.toBeDefined();

    const tampered = new Uint8Array(frame);
    tampered[0] = 2;
    expect(parseRelayFrame(tampered)).toBeNull();
  });

  it("parses frame boundaries and rejects truncated frames", () => {
    expect(parseRelayFrame(new Uint8Array(12))).toBeNull();
    const frame = new Uint8Array(RELAY_FRAME_HEADER_BYTES + 16);
    frame[0] = RELAY_FRAME_VERSION;
    expect(parseRelayFrame(frame)?.ciphertext.byteLength).toBe(16);
    const largest = new Uint8Array(MAX_RELAY_MESSAGE_BYTES);
    largest[0] = RELAY_FRAME_VERSION;
    expect(parseRelayFrame(largest)?.version).toBe(RELAY_FRAME_VERSION);
  });
});

describe("RelayProvider", () => {
  it("connects, sends a sync step, applies remote sync and awareness", async () => {
    const sockets: FakeSocket[] = [];
    const statuses: string[] = [];
    const provider = new RelayProvider(roomId, new Y.Doc(), {
      url: `wss://collab.example.com/sync/${roomId}`,
      roomKey,
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      sendIntervalMs: 0,
      reconnectBaseMs: 60_000,
      crypto: cryptoImpl,
    });
    provider.on("status", (event) => statuses.push(event.status));

    await waitFor(() => sockets.length === 1);
    expect(provider.currentStatus).toBe("connecting");
    const socket = sockets[0]!;
    socket.open();
    await waitFor(() => provider.currentStatus === "connected");
    expect(provider.diagnostics.status).toBe("connected");

    await waitFor(() => socket.sent.length > 0);
    for (const raw of socket.sent) {
      expect(textDecoder.decode(bytesOf(raw))).not.toContain(roomKey);
    }
    const key = await deriveRelayKey(roomKey, roomId, { crypto: cryptoImpl });
    const firstFrame = bytesOf(socket.sent[0]!);
    const firstPlaintext = await decryptRelayFrame(key, firstFrame, roomId, {
      crypto: cryptoImpl,
    });
    const envelopeDecoder = decoding.createDecoder(firstPlaintext);
    expect(decoding.readVarUint(envelopeDecoder)).toBe(0);
    const appDecoder = decoding.createDecoder(
      decoding.readTailAsUint8Array(envelopeDecoder),
    );
    expect(decoding.readVarUint(appDecoder)).toBe(RELAY_MESSAGE_SYNC);
    const stepDecoder = decoding.createDecoder(
      decoding.readTailAsUint8Array(appDecoder),
    );
    expect(decoding.readVarUint(stepDecoder)).toBe(syncProtocol.messageYjsSyncStep1);

    const remoteDoc = new Y.Doc();
    const step2 = await frameFor(
      key,
      encodeRelayAppPayload(RELAY_MESSAGE_SYNC, encodedSyncStep2(remoteDoc)),
    );
    socket.message(step2);
    await waitFor(() => provider.isSynced);

    const remoteAwareness = new Awareness(remoteDoc);
    remoteAwareness.setLocalStateField("user", { name: "Bob" });
    const awarenessFrame = await frameFor(
      key,
      encodeRelayAppPayload(
        RELAY_MESSAGE_AWARENESS,
        encodeAwarenessUpdate(remoteAwareness, [remoteAwareness.clientID]),
      ),
    );
    socket.message(awarenessFrame);
    await waitFor(() => provider.diagnostics.peers.relayPeers.length === 1);
    expect(provider.diagnostics.peers.relayPeers).toEqual([
      String(remoteAwareness.clientID),
    ]);

    socket.readyState = 3;
    socket.dispatch("close");
    await waitFor(() => provider.currentStatus === "offline");
    expect(provider.isSynced).toBe(false);
    expect(provider.diagnostics.peers.relayPeers).toEqual([]);
    expect(statuses).toContain("connected");
    expect(statuses).toContain("offline");

    remoteAwareness.destroy();
    remoteDoc.destroy();
    provider.destroy();
  });

  it("chunks encrypted updates larger than the relay frame limit", async () => {
    const sockets: FakeSocket[] = [];
    const doc = new Y.Doc();
    const provider = new RelayProvider(roomId, doc, {
      url: `wss://collab.example.com/sync/${roomId}`,
      roomKey,
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      sendIntervalMs: 0,
      reconnectBaseMs: 60_000,
      crypto: cryptoImpl,
    });

    await waitFor(() => sockets.length === 1);
    const socket = sockets[0]!;
    socket.open();
    await waitFor(() => socket.sent.length >= 2);
    const baseline = socket.sent.length;

    doc.getText("large").insert(0, "x".repeat(MAX_RELAY_PLAINTEXT_BYTES + 4_000));
    await waitFor(() => socket.sent.length > baseline + 1);

    const key = await deriveRelayKey(roomKey, roomId, { crypto: cryptoImpl });
    const chunks = new Map<number, Uint8Array>();
    let total = 0;
    for (const raw of socket.sent.slice(baseline)) {
      const plaintext = await decryptRelayFrame(key, bytesOf(raw), roomId, {
        crypto: cryptoImpl,
      });
      const decoder = decoding.createDecoder(plaintext);
      expect(decoding.readVarUint(decoder)).toBe(1);
      decoding.readVarUint(decoder);
      const index = decoding.readVarUint(decoder);
      total = decoding.readVarUint(decoder);
      chunks.set(index, decoding.readTailAsUint8Array(decoder));
    }
    expect(total).toBeGreaterThan(1);
    expect(chunks.size).toBe(total);

    let length = 0;
    for (let index = 0; index < total; index += 1) {
      length += chunks.get(index)?.byteLength ?? 0;
    }
    const joined = new Uint8Array(length);
    let offset = 0;
    for (let index = 0; index < total; index += 1) {
      const part = chunks.get(index);
      if (part) {
        joined.set(part, offset);
        offset += part.byteLength;
      }
    }
    const appDecoder = decoding.createDecoder(joined);
    expect(decoding.readVarUint(appDecoder)).toBe(RELAY_MESSAGE_SYNC);
    const updateDecoder = decoding.createDecoder(
      decoding.readTailAsUint8Array(appDecoder),
    );
    expect(decoding.readVarUint(updateDecoder)).toBe(syncProtocol.messageYjsUpdate);

    provider.destroy();
    doc.destroy();
  });

  it("surfaces socket errors and offline state without exposing the key", async () => {
    const sockets: FakeSocket[] = [];
    const provider = new RelayProvider(roomId, new Y.Doc(), {
      url: `wss://collab.example.com/sync/${roomId}`,
      roomKey,
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      sendIntervalMs: 0,
      reconnectBaseMs: 60_000,
      crypto: cryptoImpl,
    });

    await waitFor(() => sockets.length === 1);
    const socket = sockets[0]!;
    socket.open();
    await waitFor(() => provider.currentStatus === "connected");
    socket.dispatch("error");
    await waitFor(() => provider.currentStatus === "error");
    expect(provider.diagnostics.error).toBe("relay_socket_error");
    expect(JSON.stringify(provider.diagnostics)).not.toContain(roomKey);

    socket.readyState = 3;
    socket.dispatch("close");
    await waitFor(() => provider.diagnostics.status !== "connected");
    expect(provider.diagnostics.error).toBe("relay_socket_error");
    provider.destroy();
  });

  it("reports connection availability through testConnection", async () => {
    const sockets: FakeSocket[] = [];
    const provider = new RelayProvider(roomId, new Y.Doc(), {
      url: `wss://collab.example.com/sync/${roomId}`,
      roomKey,
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      sendIntervalMs: 0,
      reconnectBaseMs: 60_000,
      crypto: cryptoImpl,
    });

    await waitFor(() => sockets.length === 1);
    const pending = provider.testConnection(1_000);
    sockets[0]!.open();
    const result = await pending;
    expect(result.ok).toBe(true);
    expect(result.state).toBe("connected");
    provider.destroy();
  });
});

describe("outbound coalescing", () => {
  it("merges rapid document updates instead of flooding the FIFO queue", async () => {
    const sockets: FakeSocket[] = [];
    const doc = new Y.Doc();
    const provider = new RelayProvider(roomId, doc, {
      url: `wss://collab.example.com/sync/${roomId}`,
      roomKey,
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      sendIntervalMs: 0,
      reconnectBaseMs: 60_000,
      crypto: cryptoImpl,
    });
    activeProviders.add(provider);

    await waitFor(() => sockets.length === 1);
    const socket = sockets[0]!;
    socket.open();
    await waitFor(() => provider.currentStatus === "connected");
    await waitForSettled(() => socket.sent.length);
    const baseline = socket.sent.length;

    const text = doc.getText("burst");
    const updates = 120;
    for (let index = 0; index < updates; index += 1) {
      text.insert(0, "x");
    }

    const sentAfter = await waitForSettled(() => socket.sent.length - baseline);

    expect(sentAfter).toBeGreaterThan(0);
    expect(sentAfter).toBeLessThan(updates / 2);
    expect(provider.diagnostics.error).not.toBe("relay_queue_full");

    const key = await deriveRelayKey(roomKey, roomId, { crypto: cryptoImpl });
    const remoteDoc = new Y.Doc();
    for (const raw of socket.sent.slice(baseline)) {
      const plaintext = await decryptRelayFrame(key, bytesOf(raw), roomId, {
        crypto: cryptoImpl,
      });
      const decoded = decodeRelayAppFrame(plaintext);
      if (decoded?.messageType !== RELAY_MESSAGE_SYNC) {
        continue;
      }
      const decoder = decoding.createDecoder(decoded.payload);
      const encoder = encoding.createEncoder();
      syncProtocol.readSyncMessage(decoder, encoder, remoteDoc, null);
    }

    expect(remoteDoc.getText("burst").toString()).toBe("x".repeat(updates));
    remoteDoc.destroy();
  });

  it("coalesces rapid awareness updates with latest-wins state", async () => {
    const sockets: FakeSocket[] = [];
    const doc = new Y.Doc();
    const provider = new RelayProvider(roomId, doc, {
      url: `wss://collab.example.com/sync/${roomId}`,
      roomKey,
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      sendIntervalMs: 0,
      reconnectBaseMs: 60_000,
      crypto: cryptoImpl,
    });
    activeProviders.add(provider);

    await waitFor(() => sockets.length === 1);
    const socket = sockets[0]!;
    socket.open();
    await waitFor(() => provider.currentStatus === "connected");
    await waitForSettled(() => socket.sent.length);
    const baseline = socket.sent.length;

    let lastButton: "down" | "up" = "up";
    for (let index = 0; index < 100; index += 1) {
      provider.awareness.setLocalStateField("pointer", {
        x: index,
        y: index * 2,
        tool: "pointer",
      });
      lastButton = index % 2 === 0 ? "down" : "up";
      provider.awareness.setLocalStateField("button", lastButton);
    }

    const sentAfter = await waitForSettled(() => socket.sent.length - baseline);
    expect(sentAfter).toBeGreaterThan(0);
    expect(sentAfter).toBeLessThan(100);

    const key = await deriveRelayKey(roomKey, roomId, { crypto: cryptoImpl });
    const remoteDoc = new Y.Doc();
    const remoteAwareness = new Awareness(remoteDoc);
    for (const raw of socket.sent.slice(baseline)) {
      const plaintext = await decryptRelayFrame(key, bytesOf(raw), roomId, {
        crypto: cryptoImpl,
      });
      const decoded = decodeRelayAppFrame(plaintext);
      if (decoded?.messageType !== RELAY_MESSAGE_AWARENESS) {
        continue;
      }
      applyAwarenessUpdate(remoteAwareness, decoded.payload, "relay");
    }

    const remoteState = remoteAwareness.getStates().get(provider.awareness.clientID);
    expect(remoteState?.pointer).toMatchObject({
      x: 99,
      y: 198,
      tool: "pointer",
    });
    expect(remoteState?.button).toBe(lastButton);

    remoteAwareness.destroy();
    remoteDoc.destroy();
  });

  it("keeps document sync responsive while pointer awareness floods", async () => {
    const sockets: FakeSocket[] = [];
    const doc = new Y.Doc();
    const provider = new RelayProvider(roomId, doc, {
      url: `wss://collab.example.com/sync/${roomId}`,
      roomKey,
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      sendIntervalMs: 20,
      reconnectBaseMs: 60_000,
      crypto: cryptoImpl,
    });
    activeProviders.add(provider);

    await waitFor(() => sockets.length === 1);
    const socket = sockets[0]!;
    socket.open();
    await waitFor(() => provider.currentStatus === "connected");
    await waitForSettled(() => socket.sent.length);
    const baseline = socket.sent.length;

    for (let index = 0; index < 300; index += 1) {
      provider.awareness.setLocalStateField("pointer", {
        x: index,
        y: index,
        tool: "pointer",
      });
    }

    const startedAt = Date.now();
    doc.getText("starve").insert(0, "hello");

    const key = await deriveRelayKey(roomKey, roomId, { crypto: cryptoImpl });
    const remoteDoc = new Y.Doc();
    let processed = 0;
    let syncedAt: number | null = null;

    while (Date.now() - startedAt < 1_500) {
      const frames = socket.sent.slice(baseline);
      for (const raw of frames.slice(processed)) {
        const plaintext = await decryptRelayFrame(key, bytesOf(raw), roomId, {
          crypto: cryptoImpl,
        });
        const decoded = decodeRelayAppFrame(plaintext);
        if (decoded?.messageType !== RELAY_MESSAGE_SYNC) {
          continue;
        }
        const decoder = decoding.createDecoder(decoded.payload);
        const encoder = encoding.createEncoder();
        syncProtocol.readSyncMessage(decoder, encoder, remoteDoc, null);
      }
      processed = frames.length;
      if (remoteDoc.getText("starve").toString() === "hello") {
        syncedAt = Date.now();
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    const latency = (syncedAt ?? Date.now()) - startedAt;
    expect(syncedAt).not.toBeNull();
    expect(latency).toBeLessThan(1_200);
    remoteDoc.destroy();
  });
});

import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import { normalizeBaseUrl, isRoomId } from "./room";

export const RELAY_FRAME_VERSION = 1;
export const RELAY_IV_BYTES = 12;
export const RELAY_TAG_BYTES = 16;
export const RELAY_FRAME_HEADER_BYTES = 1 + RELAY_IV_BYTES;
export const MAX_RELAY_MESSAGE_BYTES = 256 * 1024;
export const RELAY_KDF_ITERATIONS = 100_000;
export const RELAY_HEARTBEAT_MS = 15_000;
export const RELAY_CONNECT_TIMEOUT_MS = 12_000;
export const RELAY_MAX_OUTBOUND_QUEUE = 2_048;
export const RELAY_MAX_REASSEMBLY_BYTES = 16 * 1024 * 1024;
export const RELAY_MAX_CHUNKS = 4_096;
export const RELAY_CHUNK_TTL_MS = 30_000;
export const RELAY_SEND_INTERVAL_MS = 16;
export const RELAY_DOC_FLUSH_MS = 16;
export const RELAY_AWARENESS_FLUSH_MS = 25;
export const RELAY_MAX_PENDING_DOC_UPDATES = 256;

export const MAX_RELAY_PLAINTEXT_BYTES =
  MAX_RELAY_MESSAGE_BYTES - RELAY_FRAME_HEADER_BYTES - RELAY_TAG_BYTES;

export const RELAY_MESSAGE_SYNC = 0;
export const RELAY_MESSAGE_AWARENESS = 1;

const ENVELOPE_APP = 0;
const ENVELOPE_CHUNK = 1;
const CHUNK_HEADER_ALLOWANCE = 24;
const MAX_OUTBOUND_CHUNK_DATA = MAX_RELAY_PLAINTEXT_BYTES - CHUNK_HEADER_ALLOWANCE;
const MAX_REASSEMBLY_ENTRIES = 16;
const WS_OPEN = 1;

const textEncoder = new TextEncoder();

export type RelayStatus = "connecting" | "connected" | "offline" | "error";

export interface RelayPeerState {
  relayPeers: string[];
}

export interface RelayDiagnostics {
  url: string;
  status: RelayStatus;
  synced: boolean;
  peers: RelayPeerState;
  error: string | null;
  online: boolean;
  reconnectAttempts: number;
}

export interface RelayTestResult {
  ok: boolean;
  state: RelayStatus;
  latencyMs: number | null;
  error: string | null;
}

export interface RelayFrame {
  version: number;
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

export interface RelayCryptoOptions {
  subtle?: SubtleCrypto;
  crypto?: Crypto;
}

export interface RelaySocketEvent {
  data?: unknown;
  code?: number;
  reason?: string;
}

export interface RelaySocketLike {
  readyState: number;
  binaryType?: string;
  send: (data: string | ArrayBuffer | Uint8Array) => void;
  close: (code?: number, reason?: string) => void;
  addEventListener: (
    type: "open" | "close" | "error" | "message",
    listener: (event: RelaySocketEvent) => void,
  ) => void;
  removeEventListener?: (
    type: "open" | "close" | "error" | "message",
    listener: (event: RelaySocketEvent) => void,
  ) => void;
}

export interface RelayProviderOptions {
  url: string;
  roomKey: string;
  connect?: boolean;
  createSocket?: (url: string) => RelaySocketLike;
  sendIntervalMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  heartbeatMs?: number;
  connectTimeoutMs?: number;
  random?: () => number;
  crypto?: Crypto;
}

type RelayEventMap = {
  status: { status: RelayStatus };
  synced: { synced: boolean };
  peers: RelayPeerState;
  diagnostics: RelayDiagnostics;
};

type RelayEventListener<K extends keyof RelayEventMap> = (
  event: RelayEventMap[K],
) => void;

interface Reassembly {
  total: number;
  parts: Uint8Array[];
  received: Set<number>;
  bytes: number;
  createdAt: number;
}

function readCrypto(options: RelayCryptoOptions = {}): Crypto {
  const value = options.crypto ?? globalThis.crypto;
  if (!value) {
    throw new Error("relay_crypto_unavailable");
  }
  return value;
}

function readSubtle(options: RelayCryptoOptions = {}): SubtleCrypto {
  const subtle = options.subtle ?? readCrypto(options).subtle;
  if (!subtle) {
    throw new Error("relay_crypto_unavailable");
  }
  return subtle;
}

function randomBytes(length: number, options: RelayCryptoOptions = {}): Uint8Array {
  const crypto = readCrypto(options);
  if (typeof crypto.getRandomValues !== "function") {
    throw new Error("relay_crypto_unavailable");
  }
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function asBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function roomSalt(roomId: string): Uint8Array<ArrayBuffer> {
  return asBufferSource(textEncoder.encode(`sourisboard-relay-v1:${roomId}`));
}

function frameAad(version: number, roomId: string): Uint8Array<ArrayBuffer> {
  const encoded = textEncoder.encode(`sourisboard-relay:${roomId}`);
  const aad = new Uint8Array(encoded.length + 1);
  aad[0] = version;
  aad.set(encoded, 1);
  return aad;
}

export function relayUrl(baseUrl: string, roomId: string): string {
  if (!isRoomId(roomId)) {
    throw new Error("collab_invalid_room_id");
  }
  const base = new URL(normalizeBaseUrl(baseUrl));
  const protocol = base.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${base.host}/sync/${roomId}`;
}

export async function deriveRelayKey(
  roomKey: string,
  roomId: string,
  options: RelayCryptoOptions = {},
): Promise<CryptoKey> {
  const subtle = readSubtle(options);
  const baseKey = await subtle.importKey(
    "raw",
    textEncoder.encode(roomKey),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: roomSalt(roomId),
      iterations: RELAY_KDF_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export function parseRelayFrame(frame: Uint8Array): RelayFrame | null {
  if (frame.byteLength < RELAY_FRAME_HEADER_BYTES + RELAY_TAG_BYTES) {
    return null;
  }
  const version = frame[0];
  if (version !== RELAY_FRAME_VERSION) {
    return null;
  }
  return {
    version,
    iv: frame.slice(1, RELAY_FRAME_HEADER_BYTES),
    ciphertext: frame.slice(RELAY_FRAME_HEADER_BYTES),
  };
}

export async function encryptRelayFrame(
  key: CryptoKey,
  plaintext: Uint8Array,
  roomId: string,
  options: RelayCryptoOptions = {},
): Promise<Uint8Array> {
  const subtle = readSubtle(options);
  const iv = randomBytes(RELAY_IV_BYTES, options);
  const ciphertext = new Uint8Array(
    await subtle.encrypt(
      {
        name: "AES-GCM",
        iv: asBufferSource(iv),
        additionalData: frameAad(RELAY_FRAME_VERSION, roomId),
        tagLength: 128,
      },
      key,
      asBufferSource(plaintext),
    ),
  );
  const frame = new Uint8Array(RELAY_FRAME_HEADER_BYTES + ciphertext.byteLength);
  frame[0] = RELAY_FRAME_VERSION;
  frame.set(iv, 1);
  frame.set(ciphertext, RELAY_FRAME_HEADER_BYTES);
  return frame;
}

export async function decryptRelayFrame(
  key: CryptoKey,
  frame: Uint8Array,
  roomId: string,
  options: RelayCryptoOptions = {},
): Promise<Uint8Array> {
  const parsed = parseRelayFrame(frame);
  if (!parsed) {
    throw new Error("relay_invalid_frame");
  }
  const subtle = readSubtle(options);
  const plaintext = await subtle.decrypt(
    {
      name: "AES-GCM",
      iv: asBufferSource(parsed.iv),
      additionalData: frameAad(parsed.version, roomId),
      tagLength: 128,
    },
    key,
    asBufferSource(parsed.ciphertext),
  );
  return new Uint8Array(plaintext);
}

export function encodeRelayAppPayload(
  messageType: number,
  payload: Uint8Array,
): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, ENVELOPE_APP);
  encoding.writeVarUint(encoder, messageType);
  encoding.writeUint8Array(encoder, payload);
  return encoding.toUint8Array(encoder);
}

function encodeChunkPayload(
  id: number,
  index: number,
  total: number,
  data: Uint8Array,
): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, ENVELOPE_CHUNK);
  encoding.writeVarUint(encoder, id);
  encoding.writeVarUint(encoder, index);
  encoding.writeVarUint(encoder, total);
  encoding.writeUint8Array(encoder, data);
  return encoding.toUint8Array(encoder);
}

function concatChunks(parts: readonly Uint8Array[], total: number): Uint8Array {
  let length = 0;
  for (const part of parts) {
    length += part.byteLength;
  }
  const joined = new Uint8Array(length);
  let offset = 0;
  for (let index = 0; index < total; index += 1) {
    const part = parts[index];
    if (!part) {
      continue;
    }
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined;
}

function readOnline(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") {
    return true;
  }
  return navigator.onLine;
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
  }
  if (typeof data === "string") {
    return textEncoder.encode(data);
  }
  return null;
}

async function readSocketData(data: unknown): Promise<Uint8Array | null> {
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer());
  }
  return toBytes(data);
}

function defaultCreateSocket(url: string): RelaySocketLike {
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  return socket as unknown as RelaySocketLike;
}

export class RelayProvider {
  readonly doc: Y.Doc;
  readonly awareness: Awareness;
  readonly url: string;
  readonly roomId: string;

  private readonly roomKey: string;
  private readonly createSocket: (url: string) => RelaySocketLike;
  private readonly sendIntervalMs: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly heartbeatMs: number;
  private readonly connectTimeoutMs: number;
  private readonly random: () => number;
  private readonly cryptoOptions: RelayCryptoOptions;

  private readonly listeners = new Map<
    keyof RelayEventMap,
    Set<(event: RelayEventMap[keyof RelayEventMap]) => void>
  >();

  private socket: RelaySocketLike | null = null;
  private key: CryptoKey | null = null;
  private keyPromise: Promise<CryptoKey> | null = null;
  private outbound: Uint8Array[] = [];
  private pendingDocUpdates: Uint8Array[] = [];
  private pendingAwarenessClients = new Set<number>();
  private docFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private awarenessFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private reassembly = new Map<string, Reassembly>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempts = 0;
  private lastSendAt = 0;
  private pumping = false;
  private chunkCounter = 0;
  private attempt = 0;
  private shouldConnect: boolean;
  private destroyed = false;
  private online = readOnline();
  private status: RelayStatus = "offline";
  private synced = false;
  private lastError: string | null = null;
  private peerList: string[] = [];
  private hasWindow = typeof window !== "undefined";

  private readonly handleWindowOffline = () => {
    this.online = false;
    this.stopHeartbeat();
    this.clearReconnect();
    this.teardownSocket();
    this.emitPeers([]);
    this.setSynced(false);
    this.setStatus("offline");
    this.emitDiagnostics();
  };

  private readonly handleWindowOnline = () => {
    this.online = true;
    this.emitDiagnostics();
    if (this.shouldConnect && !this.socket) {
      this.connect();
    }
  };

  private readonly handleDocUpdate = (
    update: Uint8Array,
    origin: unknown,
  ): void => {
    if (origin === this) {
      return;
    }
    if (this.pendingDocUpdates.length >= RELAY_MAX_PENDING_DOC_UPDATES) {
      this.pendingDocUpdates = [Y.mergeUpdates(this.pendingDocUpdates)];
    }
    this.pendingDocUpdates.push(update);
    this.scheduleDocFlush();
  };

  private readonly handleAwarenessUpdate = (
    change: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ): void => {
    this.refreshPeers();
    if (origin === this) {
      return;
    }
    const clients = [...change.added, ...change.updated, ...change.removed];
    if (clients.length === 0) {
      return;
    }
    for (const client of clients) {
      this.pendingAwarenessClients.add(client);
    }
    this.scheduleAwarenessFlush();
  };

  constructor(roomId: string, doc: Y.Doc, options: RelayProviderOptions) {
    if (!isRoomId(roomId)) {
      throw new Error("collab_invalid_room_id");
    }
    if (!options.roomKey) {
      throw new Error("collab_invalid_room_key");
    }
    this.roomId = roomId;
    this.roomKey = options.roomKey;
    this.doc = doc;
    this.url = options.url;
    this.createSocket = options.createSocket ?? defaultCreateSocket;
    this.sendIntervalMs = options.sendIntervalMs ?? RELAY_SEND_INTERVAL_MS;
    this.reconnectBaseMs = options.reconnectBaseMs ?? 500;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 15_000;
    this.heartbeatMs = options.heartbeatMs ?? RELAY_HEARTBEAT_MS;
    this.connectTimeoutMs = options.connectTimeoutMs ?? RELAY_CONNECT_TIMEOUT_MS;
    this.random = options.random ?? Math.random;
    this.cryptoOptions = options.crypto ? { crypto: options.crypto } : {};
    this.awareness = new Awareness(doc);
    this.shouldConnect = options.connect !== false;

    this.doc.on("update", this.handleDocUpdate);
    this.awareness.on("update", this.handleAwarenessUpdate);
    if (this.hasWindow) {
      window.addEventListener("offline", this.handleWindowOffline);
      window.addEventListener("online", this.handleWindowOnline);
    }

    if (this.shouldConnect) {
      this.connect();
    }
  }

  on<K extends keyof RelayEventMap>(
    event: K,
    listener: RelayEventListener<K>,
  ): void {
    let handlers = this.listeners.get(event);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(event, handlers);
    }
    handlers.add(listener as (event: RelayEventMap[keyof RelayEventMap]) => void);
  }

  off<K extends keyof RelayEventMap>(
    event: K,
    listener: RelayEventListener<K>,
  ): void {
    this.listeners
      .get(event)
      ?.delete(listener as (event: RelayEventMap[keyof RelayEventMap]) => void);
  }

  get diagnostics(): RelayDiagnostics {
    return {
      url: this.url,
      status: this.status,
      synced: this.synced,
      peers: { relayPeers: [...this.peerList] },
      error: this.lastError,
      online: this.online,
      reconnectAttempts: this.reconnectAttempts,
    };
  }

  get currentStatus(): RelayStatus {
    return this.status;
  }

  get isSynced(): boolean {
    return this.synced;
  }

  connect(): void {
    if (this.destroyed) {
      return;
    }
    this.shouldConnect = true;
    if (this.socket) {
      return;
    }
    this.clearReconnect();
    if (!this.online) {
      this.setStatus("offline");
      return;
    }
    this.setStatus("connecting");
    void this.openSocket();
  }

  disconnect(): void {
    this.shouldConnect = false;
    this.attempt += 1;
    this.clearReconnect();
    this.clearConnectTimer();
    this.stopHeartbeat();
    this.clearFlushTimers();
    this.teardownSocket();
    this.outbound = [];
    this.pendingDocUpdates = [];
    this.pendingAwarenessClients.clear();
    this.reassembly.clear();
    this.removeRemoteAwareness();
    this.emitPeers([]);
    this.setSynced(false);
    this.setStatus("offline");
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.disconnect();
    this.doc.off("update", this.handleDocUpdate);
    this.awareness.off("update", this.handleAwarenessUpdate);
    if (this.hasWindow) {
      window.removeEventListener("offline", this.handleWindowOffline);
      window.removeEventListener("online", this.handleWindowOnline);
    }
    this.listeners.clear();
    this.awareness.destroy();
  }

  async testConnection(timeoutMs = 3_000): Promise<RelayTestResult> {
    if (!this.socket && this.shouldConnect) {
      this.connect();
    }
    const startedAt = Date.now();
    return await new Promise<RelayTestResult>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let settled = false;
      const finish = (ok: boolean, error: string | null) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve({
          ok,
          state: this.status,
          latencyMs: ok ? Math.max(0, Date.now() - startedAt) : null,
          error,
        });
      };
      const check = () => {
        if (this.destroyed) {
          finish(false, this.lastError ?? "relay_destroyed");
          return;
        }
        if (this.socket?.readyState === WS_OPEN) {
          finish(true, null);
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          finish(false, this.online ? "timeout" : "relay_offline");
          return;
        }
        timer = setTimeout(check, 25);
      };
      check();
    });
  }

  private scheduleDocFlush(): void {
    if (this.docFlushTimer !== null || this.destroyed) {
      return;
    }
    this.docFlushTimer = setTimeout(() => {
      this.docFlushTimer = null;
      this.flushDocUpdates();
    }, RELAY_DOC_FLUSH_MS);
  }

  private flushDocUpdates(): void {
    if (this.pendingDocUpdates.length === 0) {
      return;
    }
    const updates = this.pendingDocUpdates;
    this.pendingDocUpdates = [];
    const merged = updates.length === 1 ? updates[0]! : Y.mergeUpdates(updates);
    const encoder = encoding.createEncoder();
    syncProtocol.writeUpdate(encoder, merged);
    this.sendApplication(RELAY_MESSAGE_SYNC, encoding.toUint8Array(encoder));
  }

  private scheduleAwarenessFlush(): void {
    if (this.awarenessFlushTimer !== null || this.destroyed) {
      return;
    }
    this.awarenessFlushTimer = setTimeout(() => {
      this.awarenessFlushTimer = null;
      this.flushAwarenessUpdates();
    }, RELAY_AWARENESS_FLUSH_MS);
  }

  private flushAwarenessUpdates(): void {
    if (this.pendingAwarenessClients.size === 0) {
      return;
    }
    const clients = [...this.pendingAwarenessClients];
    this.pendingAwarenessClients.clear();
    this.sendAwareness(clients);
  }

  private clearFlushTimers(): void {
    if (this.docFlushTimer !== null) {
      clearTimeout(this.docFlushTimer);
      this.docFlushTimer = null;
    }
    if (this.awarenessFlushTimer !== null) {
      clearTimeout(this.awarenessFlushTimer);
      this.awarenessFlushTimer = null;
    }
  }

  private sendApplication(messageType: number, payload: Uint8Array): void {
    if (this.socket?.readyState !== WS_OPEN) {
      return;
    }
    const plaintext = encodeRelayAppPayload(messageType, payload);
    if (plaintext.byteLength <= MAX_RELAY_PLAINTEXT_BYTES) {
      this.enqueueFrame(plaintext);
      return;
    }

    const body = plaintext.subarray(1);
    const total = Math.ceil(body.byteLength / MAX_OUTBOUND_CHUNK_DATA);
    if (total <= 0 || total > RELAY_MAX_CHUNKS) {
      this.recordError("relay_message_too_large");
      return;
    }
    this.chunkCounter = (this.chunkCounter + 1) >>> 0;
    const randomId = randomBytes(4, this.cryptoOptions);
    const id =
      (this.chunkCounter ^
        (randomId[0]! << 24) ^
        (randomId[1]! << 16) ^
        (randomId[2]! << 8) ^
        randomId[3]!) >>>
      0;
    for (let index = 0; index < total; index += 1) {
      const start = index * MAX_OUTBOUND_CHUNK_DATA;
      const end = Math.min(start + MAX_OUTBOUND_CHUNK_DATA, body.byteLength);
      this.enqueueFrame(
        encodeChunkPayload(id, index, total, body.subarray(start, end)),
      );
    }
  }

  private enqueueFrame(plaintext: Uint8Array): void {
    if (this.outbound.length >= RELAY_MAX_OUTBOUND_QUEUE) {
      this.recordError("relay_queue_full");
      return;
    }
    this.outbound.push(plaintext);
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.pumping) {
      return;
    }
    this.pumping = true;
    try {
      while (
        !this.destroyed &&
        this.outbound.length > 0 &&
        this.socket?.readyState === WS_OPEN
      ) {
        const key = this.key;
        if (!key) {
          break;
        }
        const plaintext = this.outbound.shift();
        if (!plaintext) {
          break;
        }
        const frame = await encryptRelayFrame(
          key,
          plaintext,
          this.roomId,
          this.cryptoOptions,
        );
        if (frame.byteLength > MAX_RELAY_MESSAGE_BYTES) {
          this.recordError("relay_message_too_large");
          continue;
        }
        await this.waitForSendSlot();
        if (
          this.destroyed ||
          !this.socket ||
          this.socket.readyState !== WS_OPEN
        ) {
          break;
        }
        try {
          this.socket.send(frame);
        } catch {
          this.recordError("relay_send_failed");
          break;
        }
      }
    } finally {
      this.pumping = false;
      if (
        !this.destroyed &&
        this.outbound.length > 0 &&
        this.socket?.readyState === WS_OPEN
      ) {
        void this.pump();
      }
    }
  }

  private async waitForSendSlot(): Promise<void> {
    if (this.sendIntervalMs <= 0) {
      this.lastSendAt = Date.now();
      return;
    }
    const now = Date.now();
    const wait = this.lastSendAt + this.sendIntervalMs - now;
    if (wait > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, wait));
    }
    this.lastSendAt = Date.now();
  }

  private async openSocket(): Promise<void> {
    const token = ++this.attempt;
    try {
      if (!this.keyPromise) {
        this.keyPromise = deriveRelayKey(
          this.roomKey,
          this.roomId,
          this.cryptoOptions,
        );
      }
      const key = await this.keyPromise;
      if (
        token !== this.attempt ||
        this.destroyed ||
        !this.shouldConnect ||
        this.socket
      ) {
        return;
      }
      this.key = key;
      const socket = this.createSocket(this.url);
      this.socket = socket;
      try {
        socket.binaryType = "arraybuffer";
      } catch {}

      socket.addEventListener("open", () => {
        if (token !== this.attempt || this.socket !== socket) {
          return;
        }
        this.clearConnectTimer();
        this.reconnectAttempts = 0;
        this.lastError = null;
        this.setStatus("connected");
        this.startHeartbeat();
        this.sendSyncStep1();
        this.sendAwareness([this.awareness.clientID]);
        this.emitDiagnostics();
        void this.pump();
      });
      socket.addEventListener("message", (event) => {
        if (this.socket !== socket) {
          return;
        }
        void this.handleIncoming(event.data);
      });
      socket.addEventListener("error", () => {
        if (this.socket !== socket) {
          return;
        }
        this.recordError("relay_socket_error");
        this.setStatus("error");
      });
      socket.addEventListener("close", () => {
        if (this.socket !== socket) {
          return;
        }
        this.handleSocketClose();
      });

      this.connectTimer = setTimeout(() => {
        if (
          this.socket === socket &&
          socket.readyState !== WS_OPEN &&
          token === this.attempt
        ) {
          this.recordError("relay_connect_timeout");
          try {
            socket.close();
          } catch {}
        }
      }, this.connectTimeoutMs);
    } catch {
      if (token === this.attempt && !this.destroyed) {
        this.recordError("relay_start_failed");
        this.setStatus("error");
        this.scheduleReconnect();
      }
    }
  }

  private handleSocketClose(): void {
    this.clearConnectTimer();
    this.stopHeartbeat();
    this.clearFlushTimers();
    this.socket = null;
    this.key = null;
    this.outbound = [];
    this.pendingDocUpdates = [];
    this.pendingAwarenessClients.clear();
    this.reassembly.clear();
    this.removeRemoteAwareness();
    this.emitPeers([]);
    this.setSynced(false);
    if (this.destroyed || !this.shouldConnect) {
      this.setStatus("offline");
      return;
    }
    this.setStatus(this.lastError ? "error" : "offline");
    if (!this.online) {
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (
      this.destroyed ||
      !this.shouldConnect ||
      !this.online ||
      this.reconnectTimer !== null
    ) {
      return;
    }
    const attemptIndex = Math.min(this.reconnectAttempts, 6);
    this.reconnectAttempts += 1;
    const base = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * 2 ** attemptIndex,
    );
    const jitter = Math.floor(base * 0.25 * this.random());
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shouldConnect || this.destroyed || this.socket || !this.online) {
        return;
      }
      this.setStatus("connecting");
      void this.openSocket();
    }, base + jitter);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    if (this.heartbeatMs <= 0) {
      return;
    }
    this.heartbeatTimer = setInterval(() => {
      if (this.socket?.readyState !== WS_OPEN) {
        return;
      }
      if (this.awareness.getLocalState() === null) {
        return;
      }
      this.sendAwareness([this.awareness.clientID]);
    }, this.heartbeatMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private teardownSocket(): void {
    const socket = this.socket;
    this.socket = null;
    this.key = null;
    if (!socket) {
      return;
    }
    try {
      socket.close(1000, "closed");
    } catch {}
  }

  private sendSyncStep1(): void {
    const encoder = encoding.createEncoder();
    syncProtocol.writeSyncStep1(encoder, this.doc);
    this.sendApplication(RELAY_MESSAGE_SYNC, encoding.toUint8Array(encoder));
  }

  private sendAwareness(clients: readonly number[]): void {
    if (clients.length === 0) {
      return;
    }
    const update = encodeAwarenessUpdate(this.awareness, [...clients]);
    this.sendApplication(RELAY_MESSAGE_AWARENESS, update);
  }

  private async handleIncoming(data: unknown): Promise<void> {
    try {
      const bytes = await readSocketData(data);
      if (!bytes || bytes.byteLength === 0) {
        return;
      }
      const key = this.key;
      if (!key) {
        return;
      }
      const plaintext = await decryptRelayFrame(
        key,
        bytes,
        this.roomId,
        this.cryptoOptions,
      );
      if (this.lastError === "relay_frame_rejected") {
        this.lastError = null;
        this.emitDiagnostics();
      }
      this.handlePlaintext(plaintext);
    } catch {
      this.recordError("relay_frame_rejected");
    }
  }

  private handlePlaintext(plaintext: Uint8Array): void {
    if (plaintext.byteLength === 0) {
      return;
    }
    const decoder = decoding.createDecoder(plaintext);
    const envelope = decoding.readVarUint(decoder);
    if (envelope === ENVELOPE_CHUNK) {
      this.handleChunk(decoder);
      return;
    }
    if (envelope !== ENVELOPE_APP) {
      return;
    }
    this.dispatchApplication(decoding.readTailAsUint8Array(decoder));
  }

  private handleChunk(decoder: decoding.Decoder): void {
    const id = decoding.readVarUint(decoder);
    const index = decoding.readVarUint(decoder);
    const total = decoding.readVarUint(decoder);
    const data = decoding.readTailAsUint8Array(decoder);
    if (
      total <= 0 ||
      total > RELAY_MAX_CHUNKS ||
      index >= total ||
      data.byteLength === 0
    ) {
      this.recordError("relay_frame_rejected");
      return;
    }

    const now = Date.now();
    for (const [key, value] of this.reassembly) {
      if (now - value.createdAt > RELAY_CHUNK_TTL_MS) {
        this.reassembly.delete(key);
      }
    }
    if (this.reassembly.size >= MAX_REASSEMBLY_ENTRIES) {
      const oldest = this.reassembly.keys().next().value;
      if (typeof oldest === "string") {
        this.reassembly.delete(oldest);
      }
    }

    const key = `${id}:${total}`;
    let state = this.reassembly.get(key);
    if (!state) {
      state = {
        total,
        parts: new Array<Uint8Array>(total),
        received: new Set<number>(),
        bytes: 0,
        createdAt: now,
      };
      this.reassembly.set(key, state);
    }
    if (state.received.has(index)) {
      return;
    }
    state.received.add(index);
    state.parts[index] = data;
    state.bytes += data.byteLength;
    if (state.bytes > RELAY_MAX_REASSEMBLY_BYTES) {
      this.reassembly.delete(key);
      this.recordError("relay_message_too_large");
      return;
    }
    if (state.received.size === state.total) {
      const joined = concatChunks(state.parts, state.total);
      this.reassembly.delete(key);
      this.dispatchApplication(joined);
    }
  }

  private dispatchApplication(payload: Uint8Array): void {
    if (payload.byteLength === 0) {
      return;
    }
    const decoder = decoding.createDecoder(payload);
    const messageType = decoding.readVarUint(decoder);
    const message = decoding.readTailAsUint8Array(decoder);
    if (messageType === RELAY_MESSAGE_SYNC) {
      this.handleSyncMessage(message);
      return;
    }
    if (messageType === RELAY_MESSAGE_AWARENESS) {
      applyAwarenessUpdate(this.awareness, message, this);
    }
  }

  private handleSyncMessage(payload: Uint8Array): void {
    const decoder = decoding.createDecoder(payload);
    const encoder = encoding.createEncoder();
    const messageType = syncProtocol.readSyncMessage(
      decoder,
      encoder,
      this.doc,
      this,
    );
    if (encoding.length(encoder) > 1) {
      this.sendApplication(RELAY_MESSAGE_SYNC, encoding.toUint8Array(encoder));
    }
    if (
      messageType === syncProtocol.messageYjsSyncStep2 ||
      messageType === syncProtocol.messageYjsSyncStep1
    ) {
      this.setSynced(true);
    }
    if (messageType === syncProtocol.messageYjsSyncStep1) {
      this.sendAwareness([this.awareness.clientID]);
    }
  }

  private refreshPeers(): void {
    const peers: string[] = [];
    for (const clientId of this.awareness.getStates().keys()) {
      if (clientId !== this.awareness.clientID) {
        peers.push(String(clientId));
      }
    }
    peers.sort();
    if (
      peers.length === this.peerList.length &&
      peers.every((peer, index) => peer === this.peerList[index])
    ) {
      return;
    }
    this.emitPeers(peers);
  }

  private emitPeers(peers: string[]): void {
    this.peerList = [...peers];
    this.emit("peers", { relayPeers: [...this.peerList] });
    this.emitDiagnostics();
  }

  private removeRemoteAwareness(): void {
    const remote: number[] = [];
    for (const clientId of this.awareness.getStates().keys()) {
      if (clientId !== this.awareness.clientID) {
        remote.push(clientId);
      }
    }
    if (remote.length > 0) {
      removeAwarenessStates(this.awareness, remote, this);
    }
  }

  private setStatus(status: RelayStatus): void {
    if (this.status === status) {
      return;
    }
    this.status = status;
    this.emit("status", { status: this.status });
    this.emitDiagnostics();
  }

  private setSynced(synced: boolean): void {
    if (this.synced === synced) {
      return;
    }
    this.synced = synced;
    this.emit("synced", { synced: this.synced });
    this.emitDiagnostics();
  }

  private recordError(error: string): void {
    this.lastError = error;
    this.emitDiagnostics();
  }

  private emit<K extends keyof RelayEventMap>(
    event: K,
    value: RelayEventMap[K],
  ): void {
    const handlers = this.listeners.get(event);
    if (!handlers) {
      return;
    }
    for (const handler of [...handlers]) {
      (handler as RelayEventListener<K>)(value);
    }
  }

  private emitDiagnostics(): void {
    this.emit("diagnostics", this.diagnostics);
  }
}

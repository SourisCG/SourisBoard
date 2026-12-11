export type CollabSignalingState = "connecting" | "connected" | "offline" | "error";

export interface SignalingSocketLike {
  readyState?: number;
  send?: (data: string) => void;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface SignalingConnectionLike {
  url?: string;
  connected?: boolean;
  connecting?: boolean;
  ws?: SignalingSocketLike | null;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  off?: (event: string, handler: (...args: unknown[]) => void) => void;
  send?: (message: unknown) => void;
}

export interface SignalingSnapshot {
  state: CollabSignalingState;
  error: string | null;
  connections: number;
  url: string | null;
  online: boolean;
}

export interface SignalingTestResult {
  ok: boolean;
  state: CollabSignalingState;
  latencyMs: number | null;
  error: string | null;
}

export interface SignalingStatusMonitorOptions {
  getConnections: () => readonly SignalingConnectionLike[];
  onChange?: (snapshot: SignalingSnapshot) => void;
  pollIntervalMs?: number;
  isOnline?: () => boolean;
}

const WS_CONNECTING = 0;
const WS_OPEN = 1;
const DEFAULT_POLL_INTERVAL_MS = 750;
const SIGNALING_SOCKET_ERROR = "signaling_socket_error";

interface ConnectionAttachment {
  connection: SignalingConnectionLike;
  socket: SignalingSocketLike | null;
  handleConnect: () => void;
  handleDisconnect: () => void;
  handleOpen: () => void;
  handleClose: () => void;
  handleError: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function socketOf(connection: SignalingConnectionLike): SignalingSocketLike | null {
  return connection.ws ?? null;
}

function connectionIsOpen(connection: SignalingConnectionLike): boolean {
  if (connection.connected === true) {
    return true;
  }
  const socket = socketOf(connection);
  return socket?.readyState === WS_OPEN;
}

function connectionIsOpening(connection: SignalingConnectionLike): boolean {
  if (connection.connecting === true) {
    return true;
  }
  const socket = socketOf(connection);
  return socket?.readyState === WS_CONNECTING;
}

/**
 * Watches the raw signaling WebSocket(s) owned by y-webrtc.
 *
 * y-webrtc's provider-level `status` event only reflects the provider
 * lifecycle (`shouldConnect` + room availability); it is emitted before the
 * socket is open and is not re-emitted when a socket opens. Signaling
 * connections are also shared globally per URL, so a later provider can reuse
 * an already-open socket and never observe its `connect` event. Polling plus
 * immediate state inspection covers both cases and reconnections.
 */
export class SignalingStatusMonitor {
  private readonly attachments = new Map<
    SignalingConnectionLike,
    ConnectionAttachment
  >();
  private readonly getConnections: () => readonly SignalingConnectionLike[];
  private readonly onChange: (snapshot: SignalingSnapshot) => void;
  private readonly isOnline: () => boolean;
  private readonly pollIntervalMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private snapshot: SignalingSnapshot;
  private lastError: string | null = null;
  private destroyed = false;

  constructor(options: SignalingStatusMonitorOptions) {
    this.getConnections = options.getConnections;
    this.onChange = options.onChange ?? (() => {});
    this.isOnline = options.isOnline ?? (() => true);
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.snapshot = {
      state: "connecting",
      error: null,
      connections: 0,
      url: null,
      online: this.isOnline(),
    };

    this.sync(true);
    if (this.pollIntervalMs > 0) {
      this.timer = setInterval(() => {
        this.sync(false);
      }, this.pollIntervalMs);
    }
  }

  get state(): CollabSignalingState {
    return this.snapshot.state;
  }

  get current(): SignalingSnapshot {
    return { ...this.snapshot };
  }

  refresh(): SignalingSnapshot {
    this.sync(true);
    return this.current;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const attachment of this.attachments.values()) {
      this.detach(attachment);
    }
    this.attachments.clear();
  }

  async testSignaling(timeoutMs = 3000): Promise<SignalingTestResult> {
    this.sync(true);
    const attachment = [...this.attachments.values()].find((candidate) =>
      connectionIsOpen(candidate.connection),
    );
    if (!attachment) {
      return {
        ok: false,
        state: this.snapshot.state,
        latencyMs: null,
        error:
          this.snapshot.state === "error"
            ? SIGNALING_SOCKET_ERROR
            : "signaling_not_open",
      };
    }

    const connection = attachment.connection;
    const startedAt = Date.now();
    return await new Promise<SignalingTestResult>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const handler = (...args: unknown[]) => {
        const message = args[0];
        if (isRecord(message) && message.type === "pong") {
          finish(true, null);
        }
      };
      const finish = (ok: boolean, error: string | null) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        connection.off?.("message", handler);
        resolve({
          ok,
          state: this.snapshot.state,
          latencyMs: ok ? Math.max(0, Date.now() - startedAt) : null,
          error,
        });
      };

      connection.on?.("message", handler);
      timer = setTimeout(() => {
        finish(false, "timeout");
      }, timeoutMs);

      try {
        if (typeof connection.send === "function") {
          connection.send({ type: "ping" });
        } else if (typeof attachment.socket?.send === "function") {
          attachment.socket.send(JSON.stringify({ type: "ping" }));
        } else {
          finish(false, "send_failed");
        }
      } catch {
        finish(false, "send_failed");
      }
    });
  }

  private sync(force: boolean): void {
    if (this.destroyed) {
      return;
    }
    this.scan();

    const online = this.isOnline();
    let connected = false;
    let opening = false;
    let url: string | null = null;
    for (const attachment of this.attachments.values()) {
      const connection = attachment.connection;
      if (url === null && typeof connection.url === "string") {
        url = connection.url;
      }
      if (connectionIsOpen(connection)) {
        connected = true;
      } else if (connectionIsOpening(connection)) {
        opening = true;
      }
    }

    let state: CollabSignalingState;
    if (!online) {
      state = "offline";
    } else if (connected) {
      state = "connected";
    } else if (opening || this.attachments.size === 0) {
      state = "connecting";
    } else {
      state = this.lastError ? "error" : "offline";
    }

    const next: SignalingSnapshot = {
      state,
      error: this.lastError,
      connections: this.attachments.size,
      url,
      online,
    };

    const previous = this.snapshot;
    const changed =
      force ||
      previous.state !== next.state ||
      previous.error !== next.error ||
      previous.connections !== next.connections ||
      previous.url !== next.url ||
      previous.online !== next.online;

    this.snapshot = next;
    if (changed) {
      this.onChange({ ...next });
    }
  }

  private scan(): void {
    const seen = new Set<SignalingConnectionLike>();
    for (const connection of this.getConnections()) {
      if (seen.has(connection)) {
        continue;
      }
      seen.add(connection);
      let attachment = this.attachments.get(connection);
      if (!attachment) {
        attachment = this.createAttachment(connection);
        this.attachments.set(connection, attachment);
      }
      this.attachSocket(attachment);
    }

    for (const [connection, attachment] of this.attachments) {
      if (!seen.has(connection)) {
        this.detach(attachment);
        this.attachments.delete(connection);
      }
    }
  }

  private createAttachment(connection: SignalingConnectionLike): ConnectionAttachment {
    const attachment: ConnectionAttachment = {
      connection,
      socket: null,
      handleConnect: () => {
        this.lastError = null;
        this.sync(false);
      },
      handleDisconnect: () => {
        this.sync(false);
      },
      handleOpen: () => {
        this.lastError = null;
        this.sync(false);
      },
      handleClose: () => {
        this.sync(false);
      },
      handleError: () => {
        this.lastError = SIGNALING_SOCKET_ERROR;
        this.sync(false);
      },
    };
    connection.on?.("connect", attachment.handleConnect);
    connection.on?.("disconnect", attachment.handleDisconnect);
    return attachment;
  }

  private attachSocket(attachment: ConnectionAttachment): void {
    const socket = socketOf(attachment.connection);
    if (socket === attachment.socket) {
      return;
    }
    this.detachSocket(attachment);
    attachment.socket = socket;
    if (!socket) {
      return;
    }
    socket.addEventListener?.("open", attachment.handleOpen);
    socket.addEventListener?.("close", attachment.handleClose);
    socket.addEventListener?.("error", attachment.handleError);
  }

  private detachSocket(attachment: ConnectionAttachment): void {
    const socket = attachment.socket;
    if (!socket) {
      return;
    }
    socket.removeEventListener?.("open", attachment.handleOpen);
    socket.removeEventListener?.("close", attachment.handleClose);
    socket.removeEventListener?.("error", attachment.handleError);
    attachment.socket = null;
  }

  private detach(attachment: ConnectionAttachment): void {
    this.detachSocket(attachment);
    attachment.connection.off?.("connect", attachment.handleConnect);
    attachment.connection.off?.("disconnect", attachment.handleDisconnect);
  }
}

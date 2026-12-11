import * as Y from "yjs";
import { WebrtcProvider } from "y-webrtc";
import type { Awareness } from "y-protocols/awareness";
import { signalingUrl, type RoomInfo } from "./room";
import { setLocalCollabUser, type CollabUser } from "./presence";
import {
  SignalingStatusMonitor,
  type CollabSignalingState,
  type SignalingConnectionLike,
  type SignalingTestResult,
} from "./signaling";

export const DEFAULT_STUN_SERVER = "stun:stun.cloudflare.com:3478";

export type CollabConnectionStatus = "connecting" | "connected" | "offline";

export interface CollabPeerState {
  webrtcPeers: string[];
  bcPeers: string[];
}

export interface CollabDiagnostics {
  roomId: string;
  signalingUrl: string;
  signaling: CollabSignalingState;
  peers: CollabPeerState;
  synced: boolean;
  error: string | null;
  online: boolean;
}

export interface CollabSessionOptions {
  room: RoomInfo;
  baseUrl: string;
  doc: Y.Doc;
  user: CollabUser;
  iceServers?: RTCIceServer[];
  onSynced?: (synced: boolean) => void;
  onStatus?: (status: CollabConnectionStatus) => void;
  onPeers?: (peers: CollabPeerState) => void;
  onDiagnostics?: (diagnostics: CollabDiagnostics) => void;
}

export interface CollabSession {
  provider: WebrtcProvider;
  awareness: Awareness;
  readonly synced: boolean;
  readonly status: CollabConnectionStatus;
  readonly diagnostics: CollabDiagnostics;
  onSynced: (listener: (synced: boolean) => void) => () => void;
  onStatus: (listener: (status: CollabConnectionStatus) => void) => () => void;
  onPeers: (listener: (peers: CollabPeerState) => void) => () => void;
  onDiagnostics: (listener: (diagnostics: CollabDiagnostics) => void) => () => void;
  getDiagnostics: () => CollabDiagnostics;
  testSignaling: (timeoutMs?: number) => Promise<SignalingTestResult>;
  destroy: () => void;
}

export function createCollabDoc(): Y.Doc {
  return new Y.Doc();
}

function iceServersFor(options: CollabSessionOptions): RTCIceServer[] {
  const servers: RTCIceServer[] = [{ urls: DEFAULT_STUN_SERVER }];
  if (options.iceServers) {
    servers.push(...options.iceServers);
  }
  return servers;
}

function signalingConnections(provider: WebrtcProvider): SignalingConnectionLike[] {
  const candidate = (provider as unknown as { signalingConns?: unknown })
    .signalingConns;
  if (!Array.isArray(candidate)) {
    return [];
  }
  return candidate.filter(
    (connection): connection is SignalingConnectionLike =>
      typeof connection === "object" && connection !== null,
  );
}

function windowOnline(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") {
    return true;
  }
  return navigator.onLine;
}

export function createCollabSession(options: CollabSessionOptions): CollabSession {
  const url = signalingUrl(options.baseUrl, options.room.roomId);
  const provider = new WebrtcProvider(options.room.roomId, options.doc, {
    signaling: [url],
    password: options.room.roomKey,
    peerOpts: {
      config: {
        iceServers: iceServersFor(options),
      },
    },
  });

  const awareness = provider.awareness;
  setLocalCollabUser(awareness, options.user);

  const syncedListeners = new Set<(synced: boolean) => void>();
  const statusListeners = new Set<(status: CollabConnectionStatus) => void>();
  const peerListeners = new Set<(peers: CollabPeerState) => void>();
  const diagnosticListeners = new Set<(diagnostics: CollabDiagnostics) => void>();

  let synced = false;
  let status: CollabConnectionStatus = "connecting";
  let signalingState: CollabSignalingState = "connecting";
  let signalingError: string | null = null;
  let online = windowOnline();
  let peers: CollabPeerState = { webrtcPeers: [], bcPeers: [] };

  const clonePeers = (value: CollabPeerState): CollabPeerState => ({
    webrtcPeers: [...value.webrtcPeers],
    bcPeers: [...value.bcPeers],
  });

  const diagnostics = (): CollabDiagnostics => ({
    roomId: options.room.roomId,
    signalingUrl: url,
    signaling: signalingState,
    peers: clonePeers(peers),
    synced,
    error: signalingError,
    online,
  });

  const emitSynced = (next: boolean) => {
    if (synced === next) {
      return;
    }
    synced = next;
    for (const listener of syncedListeners) {
      listener(synced);
    }
    emitDiagnostics();
  };

  const emitStatus = (next: CollabConnectionStatus) => {
    if (status === next) {
      return;
    }
    status = next;
    for (const listener of statusListeners) {
      listener(status);
    }
  };

  const emitPeers = (next: CollabPeerState) => {
    peers = clonePeers(next);
    for (const listener of peerListeners) {
      listener(clonePeers(peers));
    }
    emitDiagnostics();
  };

  function emitDiagnostics() {
    if (diagnosticListeners.size === 0) {
      return;
    }
    const next = diagnostics();
    for (const listener of diagnosticListeners) {
      listener(next);
    }
  }

  // Register option callbacks exactly like subscription methods so callers can
  // use either style. The previous implementation ignored these options, which
  // left the desktop dialog stuck on "connecting".
  if (options.onSynced) {
    syncedListeners.add(options.onSynced);
  }
  if (options.onStatus) {
    statusListeners.add(options.onStatus);
  }
  if (options.onPeers) {
    peerListeners.add(options.onPeers);
  }
  if (options.onDiagnostics) {
    diagnosticListeners.add(options.onDiagnostics);
  }

  const monitor = new SignalingStatusMonitor({
    getConnections: () => signalingConnections(provider),
    isOnline: () => online,
    onChange: (snapshot) => {
      signalingState = snapshot.state;
      signalingError = snapshot.error;
      online = snapshot.online;
      if (snapshot.state === "connected") {
        emitStatus("connected");
      } else if (snapshot.state === "connecting") {
        emitStatus("connecting");
      } else {
        emitStatus("offline");
      }
      emitDiagnostics();
    },
  });

  const handleProviderStatus = () => {
    // Provider status is a lifecycle signal, not socket readiness. Use it only
    // as a hint to re-inspect the actual signaling sockets.
    monitor.refresh();
  };

  const handleSynced = (event: { synced: boolean }) => {
    emitSynced(event.synced);
  };

  const handlePeers = (event: { webrtcPeers?: string[]; bcPeers?: string[] }) => {
    emitPeers({
      webrtcPeers: event.webrtcPeers ?? [],
      bcPeers: event.bcPeers ?? [],
    });
  };

  const handleWindowOffline = () => {
    online = false;
    monitor.refresh();
  };

  const handleWindowOnline = () => {
    online = true;
    monitor.refresh();
  };

  const hasWindow = typeof window !== "undefined";
  if (hasWindow) {
    window.addEventListener("offline", handleWindowOffline);
    window.addEventListener("online", handleWindowOnline);
  }

  provider.on("status", handleProviderStatus);
  provider.on("synced", handleSynced);
  provider.on("peers", handlePeers);

  // Deliver the current state to option callbacks once, matching the
  // immediate callback style of the subscription methods below.
  options.onSynced?.(synced);
  options.onStatus?.(status);
  options.onPeers?.(clonePeers(peers));
  options.onDiagnostics?.(diagnostics());

  let destroyed = false;

  const destroy = () => {
    if (destroyed) {
      return;
    }
    destroyed = true;

    provider.off("status", handleProviderStatus);
    provider.off("synced", handleSynced);
    provider.off("peers", handlePeers);

    if (hasWindow) {
      window.removeEventListener("offline", handleWindowOffline);
      window.removeEventListener("online", handleWindowOnline);
    }

    monitor.destroy();

    syncedListeners.clear();
    statusListeners.clear();
    peerListeners.clear();
    diagnosticListeners.clear();

    try {
      awareness.setLocalState(null);
    } catch {}

    try {
      provider.disconnect();
    } catch {}

    try {
      provider.destroy();
    } catch {}
  };

  return {
    provider,
    awareness,
    get synced() {
      return synced;
    },
    get status() {
      return status;
    },
    get diagnostics() {
      return diagnostics();
    },
    getDiagnostics() {
      return diagnostics();
    },
    testSignaling(timeoutMs) {
      return monitor.testSignaling(timeoutMs);
    },
    onSynced(listener) {
      syncedListeners.add(listener);
      listener(synced);
      return () => {
        syncedListeners.delete(listener);
      };
    },
    onStatus(listener) {
      statusListeners.add(listener);
      listener(status);
      return () => {
        statusListeners.delete(listener);
      };
    },
    onPeers(listener) {
      peerListeners.add(listener);
      listener(clonePeers(peers));
      return () => {
        peerListeners.delete(listener);
      };
    },
    onDiagnostics(listener) {
      diagnosticListeners.add(listener);
      listener(diagnostics());
      return () => {
        diagnosticListeners.delete(listener);
      };
    },
    destroy,
  };
}

export { setLocalCollabUser };
export type { CollabSignalingState, SignalingTestResult };
export type { Awareness };

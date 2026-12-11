import * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import type { RoomInfo } from "./room";
import { setLocalCollabUser, type CollabUser } from "./presence";
import {
  RelayProvider,
  relayUrl,
  type RelayDiagnostics,
  type RelayPeerState,
  type RelayStatus,
  type RelayTestResult,
} from "./relay";

export const DEFAULT_STUN_SERVER = "stun:stun.cloudflare.com:3478";

export type CollabConnectionStatus = RelayStatus;
export type CollabSignalingState = RelayStatus;
export type SignalingTestResult = RelayTestResult;

export type CollabPeerState = RelayPeerState;

export interface CollabDiagnostics {
  roomId: string;
  relayUrl: string;
  relay: RelayStatus;
  signalingUrl: string;
  signaling: RelayStatus;
  signal: RelayStatus;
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
  provider: RelayProvider;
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

function clonePeers(value: CollabPeerState): CollabPeerState {
  return { relayPeers: [...value.relayPeers] };
}

function sessionDiagnostics(
  roomId: string,
  url: string,
  provider: RelayDiagnostics,
): CollabDiagnostics {
  return {
    roomId,
    relayUrl: url,
    relay: provider.status,
    signalingUrl: url,
    signaling: provider.status,
    signal: provider.status,
    peers: clonePeers(provider.peers),
    synced: provider.synced,
    error: provider.error,
    online: provider.online,
  };
}

export function createCollabSession(options: CollabSessionOptions): CollabSession {
  const url = relayUrl(options.baseUrl, options.room.roomId);
  const provider = new RelayProvider(options.room.roomId, options.doc, {
    url,
    roomKey: options.room.roomKey,
  });

  const awareness = provider.awareness;
  setLocalCollabUser(awareness, options.user);

  const syncedListeners = new Set<(synced: boolean) => void>();
  const statusListeners = new Set<(status: CollabConnectionStatus) => void>();
  const peerListeners = new Set<(peers: CollabPeerState) => void>();
  const diagnosticListeners = new Set<(diagnostics: CollabDiagnostics) => void>();

  let synced = provider.isSynced;
  let status: CollabConnectionStatus = provider.currentStatus;
  let peers = clonePeers(provider.diagnostics.peers);
  let providerDiagnostics = provider.diagnostics;

  const diagnostics = (): CollabDiagnostics =>
    sessionDiagnostics(options.room.roomId, url, providerDiagnostics);

  const emitDiagnostics = () => {
    if (diagnosticListeners.size === 0) {
      return;
    }
    const next = diagnostics();
    for (const listener of diagnosticListeners) {
      listener(next);
    }
  };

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
    emitDiagnostics();
  };

  const emitPeers = (next: CollabPeerState) => {
    peers = clonePeers(next);
    for (const listener of peerListeners) {
      listener(clonePeers(peers));
    }
    emitDiagnostics();
  };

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

  const handleStatus = (event: { status: RelayStatus }) => {
    emitStatus(event.status);
  };
  const handleSynced = (event: { synced: boolean }) => {
    emitSynced(event.synced);
  };
  const handlePeers = (next: RelayPeerState) => {
    emitPeers(next);
  };
  const handleDiagnostics = (next: RelayDiagnostics) => {
    providerDiagnostics = next;
    emitDiagnostics();
  };

  provider.on("status", handleStatus);
  provider.on("synced", handleSynced);
  provider.on("peers", handlePeers);
  provider.on("diagnostics", handleDiagnostics);
  providerDiagnostics = provider.diagnostics;
  synced = providerDiagnostics.synced;
  status = providerDiagnostics.status;
  peers = clonePeers(providerDiagnostics.peers);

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

    provider.off("status", handleStatus);
    provider.off("synced", handleSynced);
    provider.off("peers", handlePeers);
    provider.off("diagnostics", handleDiagnostics);

    syncedListeners.clear();
    statusListeners.clear();
    peerListeners.clear();
    diagnosticListeners.clear();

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
      return provider.testConnection(timeoutMs);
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
export type { Awareness };
export type { RelayDiagnostics, RelayPeerState, RelayStatus, RelayTestResult };

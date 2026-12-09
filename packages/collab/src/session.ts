import * as Y from "yjs";
import { WebrtcProvider } from "y-webrtc";
import type { Awareness } from "y-protocols/awareness";
import { signalingUrl, type RoomInfo } from "./room";
import { setLocalCollabUser, type CollabUser } from "./presence";

export const DEFAULT_STUN_SERVER = "stun:stun.cloudflare.com:3478";

export type CollabConnectionStatus = "connecting" | "connected" | "offline";

export interface CollabPeerState {
  webrtcPeers: string[];
  bcPeers: string[];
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
}

export interface CollabSession {
  provider: WebrtcProvider;
  awareness: Awareness;
  readonly synced: boolean;
  readonly status: CollabConnectionStatus;
  onSynced: (listener: (synced: boolean) => void) => () => void;
  onStatus: (listener: (status: CollabConnectionStatus) => void) => () => void;
  onPeers: (listener: (peers: CollabPeerState) => void) => () => void;
  destroy: () => void;
}

interface SignalingConnectionLike {
  connected?: boolean;
  on?: (event: string, handler: () => void) => void;
  off?: (event: string, handler: () => void) => void;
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

  let synced = false;
  let status: CollabConnectionStatus = "connecting";
  let peers: CollabPeerState = { webrtcPeers: [], bcPeers: [] };

  const emitSynced = (next: boolean) => {
    if (synced === next) {
      return;
    }
    synced = next;
    for (const listener of syncedListeners) {
      listener(synced);
    }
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
    peers = {
      webrtcPeers: [...next.webrtcPeers],
      bcPeers: [...next.bcPeers],
    };
    for (const listener of peerListeners) {
      listener(peers);
    }
  };

  const handleStatus = (event: { connected: boolean }) => {
    if (!event.connected) {
      emitStatus("offline");
      return;
    }
    const anySignaling = signalingConnections(provider).some(
      (connection) => connection.connected === true,
    );
    emitStatus(anySignaling ? "connected" : "connecting");
  };

  const handleSynced = (event: { synced: boolean }) => {
    emitSynced(event.synced);
  };

  const handlePeers = (event: { webrtcPeers: string[]; bcPeers: string[] }) => {
    emitPeers({
      webrtcPeers: event.webrtcPeers ?? [],
      bcPeers: event.bcPeers ?? [],
    });
  };

  const connections = signalingConnections(provider);
  const handleSignalingConnect = () => emitStatus("connected");
  const handleSignalingDisconnect = () => emitStatus("offline");

  for (const connection of connections) {
    connection.on?.("connect", handleSignalingConnect);
    connection.on?.("disconnect", handleSignalingDisconnect);
  }

  const handleWindowOffline = () => emitStatus("offline");
  const handleWindowOnline = () => {
    const anySignaling = signalingConnections(provider).some(
      (connection) => connection.connected === true,
    );
    emitStatus(anySignaling ? "connected" : "connecting");
  };

  const hasWindow = typeof window !== "undefined";
  if (hasWindow) {
    window.addEventListener("offline", handleWindowOffline);
    window.addEventListener("online", handleWindowOnline);
  }

  provider.on("status", handleStatus);
  provider.on("synced", handleSynced);
  provider.on("peers", handlePeers);

  let destroyed = false;

  const destroy = () => {
    if (destroyed) {
      return;
    }
    destroyed = true;

    provider.off("status", handleStatus);
    provider.off("synced", handleSynced);
    provider.off("peers", handlePeers);

    for (const connection of connections) {
      connection.off?.("connect", handleSignalingConnect);
      connection.off?.("disconnect", handleSignalingDisconnect);
    }

    if (hasWindow) {
      window.removeEventListener("offline", handleWindowOffline);
      window.removeEventListener("online", handleWindowOnline);
    }

    syncedListeners.clear();
    statusListeners.clear();
    peerListeners.clear();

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
      listener(peers);
      return () => {
        peerListeners.delete(listener);
      };
    },
    destroy,
  };
}

export { setLocalCollabUser };
export type { Awareness };

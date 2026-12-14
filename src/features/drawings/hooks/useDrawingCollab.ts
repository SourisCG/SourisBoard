import { useCallback, useEffect, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { RoomInfo } from "@souris/collab/room";
import type {
  Awareness,
  CollabConnectionStatus,
  CollabDiagnostics,
  CollabSession,
  SignalingTestResult,
} from "@souris/collab/session";
import type {
  ExcalidrawCollaborationBinding,
  PointerUpdatePayload,
} from "@souris/collab/excalidraw";
import type { CollabUser } from "@souris/collab/presence";
import { setLocalCollabUser } from "@souris/collab/presence";
import type * as Y from "yjs";
import {
  COLLAB_IDENTITY_CHANGED_EVENT,
  getCollabBaseUrl,
  getLocalCollabIdentity,
} from "@/features/drawings/lib/collabSettings";

export type DrawingCollabPhase = "idle" | CollabConnectionStatus;

export interface CollabParticipant {
  id: string;
  name: string;
  color: string | null;
  avatarUrl?: string;
  isSelf: boolean;
}

interface AwarenessStateRecord {
  [key: string]: unknown;
}

export interface DrawingCollabController {
  phase: DrawingCollabPhase;
  synced: boolean;
  diagnostics: CollabDiagnostics | null;
  busy: boolean;
  participants: CollabParticipant[];
  followingName: string | null;
  room: RoomInfo | null;
  roomUrl: string | null;
  roomCode: string | null;
  baseUrl: string | null;
  errorKey: string | null;
  createRoom: () => Promise<void>;
  joinRoom: (input: string) => Promise<void>;
  start: () => Promise<void>;
  stop: () => void;
  testSignaling: (timeoutMs?: number) => Promise<SignalingTestResult>;
  followParticipant: (participantId: string, name?: string) => void;
  onPointerUpdate: (payload: PointerUpdatePayload) => void;
  onUserFollow: (payload: {
    userToFollow: { socketId: string; username: string };
    action: "FOLLOW" | "UNFOLLOW";
  }) => void;
}

function isRecord(value: unknown): value is AwarenessStateRecord {
  return typeof value === "object" && value !== null;
}

function readColor(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) {
    return value;
  }
  if (isRecord(value)) {
    const stroke = value.stroke;
    const background = value.background;
    if (typeof stroke === "string" && stroke) {
      return stroke;
    }
    if (typeof background === "string" && background) {
      return background;
    }
  }
  return null;
}

function sameCollabParticipants(
  prev: CollabParticipant[],
  next: CollabParticipant[],
): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i]!;
    const b = next[i]!;
    if (
      a.id !== b.id ||
      a.name !== b.name ||
      a.color !== b.color ||
      a.avatarUrl !== b.avatarUrl ||
      a.isSelf !== b.isSelf
    ) {
      return false;
    }
  }
  return true;
}

function collectParticipants(awareness: Awareness): CollabParticipant[] {
  const participants: CollabParticipant[] = [];

  for (const [clientId, rawState] of awareness.getStates()) {
    if (!isRecord(rawState)) {
      continue;
    }
    const user = isRecord(rawState.user) ? rawState.user : {};
    const isSelf = clientId === awareness.clientID;
    const name =
      typeof user.name === "string" && user.name.trim()
        ? user.name.trim()
        : isSelf
          ? "You"
          : "Guest";
    const avatarUrl = typeof user.avatarUrl === "string" ? user.avatarUrl : undefined;
    participants.push({
      id: String(clientId),
      name,
      color: readColor(user.color),
      ...(avatarUrl ? { avatarUrl } : {}),
      isSelf,
    });
  }

  return participants.sort((left, right) => {
    if (left.isSelf !== right.isSelf) {
      return left.isSelf ? -1 : 1;
    }
    return left.name.localeCompare(right.name);
  });
}

function joinErrorKey(code: string): string {
  switch (code) {
    case "collab_insecure_url":
      return "collab.insecureUrl";
    case "collab_key_in_query":
      return "collab.keyInQuery";
    default:
      return "collab.invalidRoom";
  }
}

export function useDrawingCollab(
  documentKey: string | null,
  getApi: () => ExcalidrawImperativeAPI | null,
): DrawingCollabController {
  const apiGetterRef = useRef(getApi);
  const docRef = useRef<Y.Doc | null>(null);
  const sessionRef = useRef<CollabSession | null>(null);
  const bindingRef = useRef<ExcalidrawCollaborationBinding | null>(null);
  const pointerHandlerRef = useRef<((payload: PointerUpdatePayload) => void) | null>(
    null,
  );
  const awarenessCleanupRef = useRef<(() => void) | null>(null);
  const startTokenRef = useRef(0);

  const [phase, setPhase] = useState<DrawingCollabPhase>("idle");
  const [synced, setSynced] = useState(false);
  const [diagnostics, setDiagnostics] = useState<CollabDiagnostics | null>(null);
  const [busy, setBusy] = useState(false);
  const [participants, setParticipants] = useState<CollabParticipant[]>([]);
  const [followingName, setFollowingName] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [roomUrl, setRoomUrl] = useState<string | null>(null);
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    apiGetterRef.current = getApi;
  }, [getApi]);

  useEffect(() => {
    const handleIdentityChanged = () => {
      const session = sessionRef.current;
      if (!session) {
        return;
      }
      const identity = getLocalCollabIdentity();
      const updatedUser: CollabUser = {
        id: identity.id,
        name: identity.name,
        color: identity.color,
      };
      setLocalCollabUser(session.awareness, updatedUser);
    };

    window.addEventListener(COLLAB_IDENTITY_CHANGED_EVENT, handleIdentityChanged);
    return () => {
      window.removeEventListener(
        COLLAB_IDENTITY_CHANGED_EVENT,
        handleIdentityChanged,
      );
    };
  }, []);

  const stopCurrent = useCallback(() => {
    startTokenRef.current += 1;
    awarenessCleanupRef.current?.();
    awarenessCleanupRef.current = null;
    pointerHandlerRef.current = null;

    const binding = bindingRef.current;
    const session = sessionRef.current;
    const doc = docRef.current;
    bindingRef.current = null;
    sessionRef.current = null;
    docRef.current = null;

    try {
      binding?.destroy();
    } catch {}
    try {
      session?.destroy();
    } catch {}
    try {
      doc?.destroy();
    } catch {}

    setPhase("idle");
    setSynced(false);
    setDiagnostics(null);
    setBusy(false);
    setParticipants([]);
    setFollowingName(null);
  }, []);

  const stop = useCallback(() => {
    stopCurrent();
    setErrorKey(null);
  }, [stopCurrent]);

  const clearRoom = useCallback(() => {
    setRoom(null);
    setRoomUrl(null);
    setRoomCode(null);
    setBaseUrl(null);
    setErrorKey(null);
  }, []);

  useEffect(() => {
    stopCurrent();
    clearRoom();
    return () => {
      stopCurrent();
    };
  }, [documentKey, stopCurrent, clearRoom]);

  const startSession = useCallback(
    async (targetRoom: RoomInfo, targetBaseUrl: string) => {
      const api = apiGetterRef.current();
      if (!api) {
        setErrorKey("collab.editorNotReady");
        setPhase("idle");
        return;
      }

      const token = ++startTokenRef.current;
      setBusy(true);
      setPhase("connecting");
      setSynced(false);
      setDiagnostics(null);
      setParticipants([]);
      setErrorKey(null);

      try {
        const [{ createCollabDoc, createCollabSession }, { bindExcalidraw }] =
          await Promise.all([
            import("@souris/collab/session"),
            import("@souris/collab/excalidraw"),
          ]);
        if (token !== startTokenRef.current) {
          return;
        }

        const identity = getLocalCollabIdentity();
        const user: CollabUser = {
          id: identity.id,
          name: identity.name,
          color: identity.color,
        };
        const doc = createCollabDoc();
        const session = createCollabSession({
          room: targetRoom,
          baseUrl: targetBaseUrl,
          doc,
          user,
          onStatus: (next) => {
            if (token === startTokenRef.current) {
              setPhase(next);
            }
          },
          onSynced: (next) => {
            if (token === startTokenRef.current) {
              setSynced(next);
            }
          },
          onDiagnostics: (next) => {
            if (token === startTokenRef.current) {
              setDiagnostics(next);
            }
          },
        });

        docRef.current = doc;
        sessionRef.current = session;

        const binding = bindExcalidraw(api, doc, session.awareness, user);
        bindingRef.current = binding;
        pointerHandlerRef.current = binding.onPointerUpdate;

        const updateParticipants = () => {
          if (token === startTokenRef.current) {
            const next = collectParticipants(session.awareness);
            setParticipants((prev) =>
              sameCollabParticipants(prev, next) ? prev : next,
            );
          }
        };
        session.awareness.on("change", updateParticipants);
        awarenessCleanupRef.current = () => {
          session.awareness.off("change", updateParticipants);
        };
        updateParticipants();

        setPhase(session.status);
        setSynced(session.synced);
        setDiagnostics(session.diagnostics);
      } catch {
        if (token === startTokenRef.current) {
          stopCurrent();
          setErrorKey("collab.startFailed");
        }
      } finally {
        if (token === startTokenRef.current) {
          setBusy(false);
        }
      }
    },
    [stopCurrent],
  );

  const createRoom = useCallback(async () => {
    const configuredBase = getCollabBaseUrl();
    if (!configuredBase) {
      setErrorKey("collab.baseUrlMissing");
      return;
    }

    stopCurrent();
    setErrorKey(null);
    try {
      const { buildRoomUrl, createReservedRoom } = await import("@souris/collab/room");
      // Registration is best-effort: if the worker is unreachable we keep the
      // locally generated room id so offline links still work.
      const { room: nextRoom } = await createReservedRoom(configuredBase);
      setRoom(nextRoom);
      setRoomUrl(buildRoomUrl(configuredBase, nextRoom));
      setRoomCode(`${nextRoom.roomId}:${nextRoom.roomKey}`);
      setBaseUrl(configuredBase);
    } catch {
      setErrorKey("collab.startFailed");
    }
  }, [stopCurrent]);

  const joinRoom = useCallback(
    async (input: string) => {
      const trimmed = input.trim();
      if (!trimmed) {
        setErrorKey("collab.invalidRoom");
        return;
      }

      try {
        const { buildRoomUrl, parseRoomInputResult, roomUrlHost } =
          await import("@souris/collab/room");
        const parsed = parseRoomInputResult(trimmed);
        if (!parsed.ok) {
          setErrorKey(joinErrorKey(parsed.code));
          return;
        }

        const configuredBase = getCollabBaseUrl();
        let targetBase = configuredBase;
        if (parsed.baseUrl) {
          if (configuredBase) {
            const configuredHost = roomUrlHost(configuredBase);
            const inviteHost = roomUrlHost(parsed.baseUrl);
            if (!configuredHost || !inviteHost || configuredHost !== inviteHost) {
              setErrorKey("collab.hostMismatch");
              return;
            }
          } else {
            targetBase = parsed.baseUrl;
          }
        }
        if (!targetBase) {
          setErrorKey("collab.baseUrlMissing");
          return;
        }

        const nextRoom = parsed.room;
        stopCurrent();
        setErrorKey(null);
        setRoom(nextRoom);
        setRoomUrl(buildRoomUrl(targetBase, nextRoom));
        setRoomCode(`${nextRoom.roomId}:${nextRoom.roomKey}`);
        setBaseUrl(targetBase);
        await startSession(nextRoom, targetBase);
      } catch {
        setErrorKey("collab.invalidRoom");
      }
    },
    [startSession, stopCurrent],
  );

  const start = useCallback(async () => {
    if (!room) {
      setErrorKey("collab.invalidRoom");
      return;
    }
    let configuredBase = baseUrl ?? getCollabBaseUrl();
    if (!configuredBase) {
      setErrorKey("collab.baseUrlMissing");
      return;
    }
    configuredBase = configuredBase.replace(/\/+$/, "");
    stopCurrent();
    setErrorKey(null);
    setBaseUrl(configuredBase);
    await startSession(room, configuredBase);
  }, [baseUrl, room, startSession, stopCurrent]);

  const testSignaling = useCallback(async (timeoutMs?: number) => {
    const session = sessionRef.current;
    if (!session) {
      return {
        ok: false,
        state: "offline" as const,
        latencyMs: null,
        error: "no_session",
      };
    }
    const result = await session.testSignaling(timeoutMs);
    setDiagnostics(session.diagnostics);
    return result;
  }, []);

  const followParticipant = useCallback((participantId: string, name?: string) => {
    bindingRef.current?.followUser(participantId, name);
    setFollowingName(name ?? null);
  }, []);

  const onPointerUpdate = useCallback((payload: PointerUpdatePayload) => {
    pointerHandlerRef.current?.(payload);
  }, []);

  const onUserFollow = useCallback(
    (payload: {
      userToFollow: { socketId: string; username: string };
      action: "FOLLOW" | "UNFOLLOW";
    }) => {
      setFollowingName(
        payload.action === "FOLLOW" ? payload.userToFollow.username || "Guest" : null,
      );
    },
    [],
  );

  return {
    phase,
    synced,
    diagnostics,
    busy,
    participants,
    followingName,
    room,
    roomUrl,
    roomCode,
    baseUrl,
    errorKey,
    createRoom,
    joinRoom,
    start,
    stop,
    testSignaling,
    followParticipant,
    onPointerUpdate,
    onUserFollow,
  };
}

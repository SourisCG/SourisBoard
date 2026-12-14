import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type * as CollabSettingsModule from "@/features/drawings/lib/collabSettings";
import { useDrawingCollab } from "@/features/drawings/hooks/useDrawingCollab";

interface CapturedUser {
  id: string;
  name: string;
  color: string;
}

interface CapturedSessionOptions {
  room: { roomId: string; roomKey: string };
  baseUrl: string;
  doc: unknown;
  user: CapturedUser;
  onSynced?: (synced: boolean) => void;
  onStatus?: (status: "connecting" | "connected" | "offline") => void;
  onDiagnostics?: (diagnostics: unknown) => void;
}

interface FakeAwareness {
  clientID: number;
  states: Map<number, unknown>;
  listeners: Set<() => void>;
  getStates: () => Map<number, unknown>;
  on: (event: string, listener: () => void) => void;
  off: (event: string, listener: () => void) => void;
  setLocalStateField: ReturnType<typeof vi.fn>;
  setLocalState: ReturnType<typeof vi.fn>;
  emitChange: () => void;
}

const collab = vi.hoisted(() => ({
  getCollabBaseUrl: vi.fn<() => string | null>(),
  getLocalCollabIdentity: vi.fn(),
  createRoom: vi.fn(),
  createReservedRoom: vi.fn(),
  buildRoomUrl: vi.fn(),
  parseRoomInputResult: vi.fn(),
  roomUrlHost: vi.fn(),
  createCollabDoc: vi.fn(),
  createCollabSession: vi.fn(),
  bindExcalidraw: vi.fn(),
  destroyDoc: vi.fn(),
  destroySession: vi.fn(),
  destroyBinding: vi.fn(),
  followUser: vi.fn(),
  pointerUpdate: vi.fn(),
  options: null as CapturedSessionOptions | null,
  awareness: null as FakeAwareness | null,
}));

vi.mock("@/features/drawings/lib/collabSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof CollabSettingsModule>();

  return {
    ...actual,
    getCollabBaseUrl: collab.getCollabBaseUrl,
    getLocalCollabIdentity: collab.getLocalCollabIdentity,
  };
});

vi.mock("@souris/collab/room", () => ({
  createRoom: collab.createRoom,
  createReservedRoom: collab.createReservedRoom,
  buildRoomUrl: collab.buildRoomUrl,
  parseRoomInputResult: collab.parseRoomInputResult,
  roomUrlHost: collab.roomUrlHost,
}));

vi.mock("@souris/collab/session", () => ({
  createCollabDoc: collab.createCollabDoc,
  createCollabSession: collab.createCollabSession,
}));

vi.mock("@souris/collab/excalidraw", () => ({
  bindExcalidraw: collab.bindExcalidraw,
}));

const room = {
  roomId: "room-id",
  roomKey: "room-key",
};

const identity = {
  id: "user-1",
  name: "Alice",
  color: "#ff0000",
};

const api = { id: "editor-api" } as unknown as ExcalidrawImperativeAPI;

function createAwareness(): FakeAwareness {
  const listeners = new Set<() => void>();
  const states = new Map<number, unknown>();
  return {
    clientID: 1,
    states,
    listeners,
    getStates: () => states,
    on: (event, listener) => {
      if (event === "change") {
        listeners.add(listener);
      }
    },
    off: (event, listener) => {
      if (event === "change") {
        listeners.delete(listener);
      }
    },
    setLocalStateField: vi.fn(),
    setLocalState: vi.fn(),
    emitChange: () => {
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

function setupDefaults(): void {
  collab.getCollabBaseUrl.mockReturnValue("https://collab.example.com");
  collab.getLocalCollabIdentity.mockReturnValue(identity);

  collab.createRoom.mockReturnValue(room);
  collab.createReservedRoom.mockResolvedValue({ room, reserved: true });
  collab.buildRoomUrl.mockImplementation(
    (baseUrl: string, nextRoom: { roomId: string; roomKey: string }) =>
      `${baseUrl}/r/${nextRoom.roomId}#${nextRoom.roomKey}`,
  );
  collab.roomUrlHost.mockImplementation((value: string) => {
    try {
      return new URL(value).host.toLowerCase();
    } catch {
      return null;
    }
  });
  collab.parseRoomInputResult.mockImplementation((input: string) => {
    if (input === "room-id:room-key") {
      return { ok: true, room, baseUrl: null };
    }
    if (input === "https://other.example.com/r/room-id#room-key") {
      return { ok: true, room, baseUrl: "https://other.example.com" };
    }
    if (
      input === "https://collab.example.com/r/room-id?utm=1#room-key" ||
      input === "https://collab.example.com/r/room-id#room-key"
    ) {
      return { ok: true, room, baseUrl: "https://collab.example.com" };
    }
    if (input === "https://collab.example.com/r/room-id?key=room-key") {
      return { ok: false, code: "collab_key_in_query" };
    }
    if (input === "http://insecure.example.com/r/room-id#room-key") {
      return { ok: false, code: "collab_insecure_url" };
    }
    return { ok: false, code: "collab_invalid_room_input" };
  });

  collab.createCollabDoc.mockImplementation(() => ({
    destroy: collab.destroyDoc,
  }));
  collab.createCollabSession.mockImplementation((options: CapturedSessionOptions) => {
    const awareness = createAwareness();
    collab.options = options;
    collab.awareness = awareness;
    return {
      provider: {},
      awareness,
      get status() {
        return "connected" as const;
      },
      get synced() {
        return false;
      },
      get diagnostics() {
        return {
          roomId: room.roomId,
          relayUrl: "wss://collab.example.com/sync/room-id",
          relay: "connected" as const,
          signalingUrl: "wss://collab.example.com/sync/room-id",
          signaling: "connected" as const,
          signal: "connected" as const,
          peers: { relayPeers: [] },
          synced: false,
          error: null,
          online: true,
        };
      },
      onSynced: vi.fn(),
      onStatus: vi.fn(),
      onPeers: vi.fn(),
      onDiagnostics: vi.fn(),
      getDiagnostics: vi.fn(),
      testSignaling: vi.fn().mockResolvedValue({
        ok: true,
        state: "connected" as const,
        latencyMs: 5,
        error: null,
      }),
      destroy: collab.destroySession,
    };
  });
  collab.bindExcalidraw.mockImplementation(() => ({
    collaborators: new Map(),
    onPointerUpdate: collab.pointerUpdate,
    followUser: collab.followUser,
    unfollowUser: vi.fn(),
    destroy: collab.destroyBinding,
  }));
}

function getApi(): ExcalidrawImperativeAPI {
  return api;
}

beforeEach(() => {
  collab.getCollabBaseUrl.mockReset();
  collab.getLocalCollabIdentity.mockReset();
  collab.createRoom.mockReset();
  collab.createReservedRoom.mockReset();
  collab.buildRoomUrl.mockReset();
  collab.parseRoomInputResult.mockReset();
  collab.roomUrlHost.mockReset();
  collab.createCollabDoc.mockReset();
  collab.createCollabSession.mockReset();
  collab.bindExcalidraw.mockReset();
  collab.destroyDoc.mockReset();
  collab.destroySession.mockReset();
  collab.destroyBinding.mockReset();
  collab.followUser.mockReset();
  collab.pointerUpdate.mockReset();
  collab.options = null;
  collab.awareness = null;
  setupDefaults();
});

describe("useDrawingCollab room creation", () => {
  it("requires a configured base URL before creating a room", async () => {
    collab.getCollabBaseUrl.mockReturnValue(null);
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.createRoom();
    });

    expect(result.current.errorKey).toBe("collab.baseUrlMissing");
    expect(result.current.room).toBeNull();
    expect(collab.createRoom).not.toHaveBeenCalled();
  });

  it("creates a room URL and code without starting a session", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.createRoom();
    });

    expect(collab.createReservedRoom).toHaveBeenCalledWith(
      "https://collab.example.com",
    );
    expect(collab.buildRoomUrl).toHaveBeenCalledWith(
      "https://collab.example.com",
      room,
    );
    expect(result.current.room).toEqual(room);
    expect(result.current.roomUrl).toBe(
      "https://collab.example.com/r/room-id#room-key",
    );
    expect(result.current.roomCode).toBe("room-id:room-key");
    expect(result.current.baseUrl).toBe("https://collab.example.com");
    expect(result.current.errorKey).toBeNull();
    expect(result.current.phase).toBe("idle");
    expect(collab.createCollabSession).not.toHaveBeenCalled();
  });
});

describe("useDrawingCollab joining rooms", () => {
  it("rejects blank, invalid, and unconfigured room input", async () => {
    collab.getCollabBaseUrl.mockReturnValue(null);
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.joinRoom("   ");
    });
    expect(result.current.errorKey).toBe("collab.invalidRoom");

    await act(async () => {
      await result.current.joinRoom("room-id:room-key");
    });
    expect(result.current.errorKey).toBe("collab.baseUrlMissing");

    collab.getCollabBaseUrl.mockReturnValue("https://collab.example.com");
    await act(async () => {
      await result.current.joinRoom("not-a-room");
    });
    expect(result.current.errorKey).toBe("collab.invalidRoom");
    expect(collab.parseRoomInputResult).toHaveBeenCalledWith("not-a-room");
    expect(collab.createCollabSession).not.toHaveBeenCalled();
  });

  it("parses a code, starts the session, and tracks status and presence", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.joinRoom("  room-id:room-key  ");
    });

    expect(collab.parseRoomInputResult).toHaveBeenCalledWith("room-id:room-key");
    expect(collab.createCollabSession).toHaveBeenCalledTimes(1);
    expect(collab.options).toMatchObject({
      room,
      baseUrl: "https://collab.example.com",
      user: identity,
    });
    expect(collab.bindExcalidraw).toHaveBeenCalledWith(
      api,
      expect.anything(),
      collab.awareness,
      identity,
    );
    expect(result.current.room).toEqual(room);
    expect(result.current.roomUrl).toBe(
      "https://collab.example.com/r/room-id#room-key",
    );
    expect(result.current.roomCode).toBe("room-id:room-key");
    expect(result.current.phase).toBe("connected");
    expect(result.current.synced).toBe(false);
    expect(result.current.busy).toBe(false);

    act(() => {
      collab.options?.onStatus?.("offline");
    });
    expect(result.current.phase).toBe("offline");

    act(() => {
      collab.options?.onSynced?.(true);
    });
    expect(result.current.synced).toBe(true);

    collab.awareness?.states.set(1, {
      user: { name: "Alice", color: "#ff0000" },
    });
    collab.awareness?.states.set(2, {
      user: { name: "Bob", color: { stroke: "#00ff00" } },
    });
    act(() => {
      collab.awareness?.emitChange();
    });

    expect(result.current.participants).toEqual([
      { id: "1", name: "Alice", color: "#ff0000", isSelf: true },
      { id: "2", name: "Bob", color: "#00ff00", isSelf: false },
    ]);
  });

  it("exposes signaling diagnostics and runs a manual signaling test", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.joinRoom("room-id:room-key");
    });

    expect(result.current.diagnostics).toMatchObject({
      relay: "connected",
      peers: { relayPeers: [] },
    });

    act(() => {
      collab.options?.onDiagnostics?.({
        roomId: "room-id",
        relayUrl: "wss://collab.example.com/sync/room-id",
        relay: "error",
        signalingUrl: "wss://collab.example.com/sync/room-id",
        signaling: "error",
        signal: "error",
        peers: { relayPeers: [] },
        synced: false,
        error: "relay_socket_error",
        online: true,
      });
    });
    expect(result.current.diagnostics).toMatchObject({
      relay: "error",
      error: "relay_socket_error",
    });

    await act(async () => {
      const outcome = await result.current.testSignaling(500);
      expect(outcome.ok).toBe(true);
    });
  });

  it("rejects a pasted URL whose host differs from the configured server", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.joinRoom("https://other.example.com/r/room-id#room-key");
    });

    expect(result.current.errorKey).toBe("collab.hostMismatch");
    expect(result.current.room).toBeNull();
    expect(collab.createCollabSession).not.toHaveBeenCalled();
  });

  it("accepts a pasted URL for the configured host and canonicalizes it", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.joinRoom(
        "https://collab.example.com/r/room-id?utm=1#room-key",
      );
    });

    expect(collab.options?.baseUrl).toBe("https://collab.example.com");
    expect(result.current.baseUrl).toBe("https://collab.example.com");
    expect(result.current.roomUrl).toBe(
      "https://collab.example.com/r/room-id#room-key",
    );
  });

  it("reports insecure and query-key room URLs with clear errors", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.joinRoom("http://insecure.example.com/r/room-id#room-key");
    });
    expect(result.current.errorKey).toBe("collab.insecureUrl");

    await act(async () => {
      await result.current.joinRoom(
        "https://collab.example.com/r/room-id?key=room-key",
      );
    });
    expect(result.current.errorKey).toBe("collab.keyInQuery");
    expect(collab.createCollabSession).not.toHaveBeenCalled();
  });

  it("reports when the editor is not ready", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", () => null));

    await act(async () => {
      await result.current.joinRoom("room-id:room-key");
    });

    expect(result.current.errorKey).toBe("collab.editorNotReady");
    expect(result.current.phase).toBe("idle");
    expect(collab.createCollabSession).not.toHaveBeenCalled();
  });

  it("reports session startup failures", async () => {
    collab.createCollabSession.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.joinRoom("room-id:room-key");
    });

    expect(result.current.errorKey).toBe("collab.startFailed");
    expect(result.current.phase).toBe("idle");
    expect(result.current.busy).toBe(false);
  });
});

describe("useDrawingCollab start and stop", () => {
  it("requires a room before starting", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.errorKey).toBe("collab.invalidRoom");
    expect(collab.createCollabSession).not.toHaveBeenCalled();
  });

  it("starts a created room with a normalized base URL", async () => {
    collab.getCollabBaseUrl.mockReturnValue("https://collab.example.com///");
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.createRoom();
    });
    await act(async () => {
      await result.current.start();
    });

    expect(collab.options?.baseUrl).toBe("https://collab.example.com");
    expect(result.current.baseUrl).toBe("https://collab.example.com");
    expect(result.current.phase).toBe("connected");
  });

  it("destroys the binding, session, and document on stop", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.joinRoom("room-id:room-key");
    });

    act(() => {
      result.current.stop();
    });

    expect(collab.destroyBinding).toHaveBeenCalledTimes(1);
    expect(collab.destroySession).toHaveBeenCalledTimes(1);
    expect(collab.destroyDoc).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe("idle");
    expect(result.current.synced).toBe(false);
    expect(result.current.participants).toEqual([]);
    expect(result.current.followingName).toBeNull();
    expect(result.current.errorKey).toBeNull();
  });

  it("stops the active session when the document changes", async () => {
    const { result, rerender } = renderHook(
      ({ documentKey }: { documentKey: string }) =>
        useDrawingCollab(documentKey, getApi),
      { initialProps: { documentKey: "doc:1" } },
    );

    await act(async () => {
      await result.current.joinRoom("room-id:room-key");
    });
    expect(result.current.phase).toBe("connected");

    rerender({ documentKey: "doc:2" });

    await waitFor(() => {
      expect(collab.destroyBinding).toHaveBeenCalledTimes(1);
    });
    expect(collab.destroySession).toHaveBeenCalledTimes(1);
    expect(collab.destroyDoc).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe("idle");
    expect(result.current.room).toBeNull();
    expect(result.current.roomUrl).toBeNull();
    expect(result.current.roomCode).toBeNull();
  });
});

describe("useDrawingCollab presence helpers", () => {
  it("forwards follow and pointer updates to the editor binding", async () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    await act(async () => {
      await result.current.joinRoom("room-id:room-key");
    });

    act(() => {
      result.current.followParticipant("2", "Bob");
    });

    expect(collab.followUser).toHaveBeenCalledWith("2", "Bob");
    expect(result.current.followingName).toBe("Bob");

    const pointer = {
      pointer: { x: 10, y: 20, tool: "pointer" as const },
      button: "down" as const,
    };
    act(() => {
      result.current.onPointerUpdate(pointer);
    });

    expect(collab.pointerUpdate).toHaveBeenCalledWith(pointer);
  });

  it("tracks followed users from Excalidraw follow events", () => {
    const { result } = renderHook(() => useDrawingCollab("doc:1", getApi));

    act(() => {
      result.current.onUserFollow({
        userToFollow: { socketId: "2", username: "Bob" },
        action: "FOLLOW",
      });
    });
    expect(result.current.followingName).toBe("Bob");

    act(() => {
      result.current.onUserFollow({
        userToFollow: { socketId: "2", username: "Bob" },
        action: "UNFOLLOW",
      });
    });
    expect(result.current.followingName).toBeNull();
  });
});

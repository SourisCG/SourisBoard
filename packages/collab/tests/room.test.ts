import { describe, expect, it, vi } from "vitest";
import {
  ROOM_RESERVATION_PATH,
  buildRoomUrl,
  createReservedRoom,
  createRoomId,
  isRoomId,
  normalizeBaseUrl,
  parseRoomInput,
  parseRoomInputResult,
  reserveRoomId,
  signalingUrl,
} from "../src/room";

const roomId = "0123456789abcdef0123";
const roomKey = "abcdefghijklmnopqrstuvwxyz012345";

describe("base URL security", () => {
  it("accepts https and explicit localhost development URLs only", () => {
    expect(normalizeBaseUrl("https://collab.example.com/path?x=1#y")).toBe(
      "https://collab.example.com",
    );
    expect(normalizeBaseUrl("http://localhost:8787")).toBe("http://localhost:8787");
    expect(normalizeBaseUrl("http://127.0.0.1:8787")).toBe("http://127.0.0.1:8787");
    expect(normalizeBaseUrl("http://[::1]:8787")).toBe("http://[::1]:8787");
  });

  it("rejects insecure remote protocols and embedded credentials", () => {
    expect(() => normalizeBaseUrl("http://collab.example.com")).toThrow(
      "collab_insecure_url",
    );
    expect(() => normalizeBaseUrl("ws://collab.example.com")).toThrow(
      "collab_invalid_base_url",
    );
    expect(() => normalizeBaseUrl("https://user:pass@collab.example.com")).toThrow(
      "collab_invalid_base_url",
    );
  });

  it("uses wss for https bases and ws only for localhost development", () => {
    expect(signalingUrl("https://collab.example.com", roomId)).toBe(
      `wss://collab.example.com/signal/${roomId}`,
    );
    expect(signalingUrl("http://localhost:8787", roomId)).toBe(
      `ws://localhost:8787/signal/${roomId}`,
    );
    expect(() => signalingUrl("http://collab.example.com", roomId)).toThrow(
      "collab_insecure_url",
    );
  });
});

describe("room URL parsing", () => {
  it("accepts keys only from the URL fragment", () => {
    expect(parseRoomInput(`https://collab.example.com/r/${roomId}#${roomKey}`)).toEqual(
      { roomId, roomKey },
    );
    expect(
      parseRoomInput(`https://collab.example.com/r/${roomId}?utm=1#${roomKey}`),
    ).toEqual({ roomId, roomKey });
  });

  it("rejects query-string keys with a dedicated error", () => {
    expect(
      parseRoomInput(`https://collab.example.com/r/${roomId}?key=${roomKey}`),
    ).toBeNull();
    expect(
      parseRoomInputResult(`https://collab.example.com/r/${roomId}?key=${roomKey}`),
    ).toEqual({ ok: false, code: "collab_key_in_query" });
    expect(
      parseRoomInputResult(
        `https://collab.example.com/r/${roomId}?key=${roomKey}#${roomKey}`,
      ),
    ).toEqual({ ok: false, code: "collab_key_in_query" });
  });

  it("rejects insecure and websocket URLs", () => {
    expect(
      parseRoomInputResult(`http://collab.example.com/r/${roomId}#${roomKey}`),
    ).toEqual({ ok: false, code: "collab_insecure_url" });
    expect(
      parseRoomInputResult(`ws://collab.example.com/signal/${roomId}#${roomKey}`),
    ).toEqual({ ok: false, code: "collab_insecure_url" });
    expect(parseRoomInput(`http://localhost:8787/r/${roomId}#${roomKey}`)).toEqual({
      roomId,
      roomKey,
    });
  });

  it("canonicalizes invites to fragment form without query parameters", () => {
    const parsed = parseRoomInputResult(
      `https://collab.example.com/r/${roomId}?utm=1#${roomKey}`,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.baseUrl).toBe("https://collab.example.com");
    expect(
      buildRoomUrl(parsed.baseUrl ?? "https://collab.example.com", parsed.room),
    ).toBe(`https://collab.example.com/r/${roomId}#${roomKey}`);
  });

  it("continues to accept room codes and custom links", () => {
    expect(parseRoomInput(`${roomId}:${roomKey}`)).toEqual({ roomId, roomKey });
    expect(parseRoomInput(`sourisboard://room/${roomId}#${roomKey}`)).toEqual({
      roomId,
      roomKey,
    });
    expect(parseRoomInputResult(`sourisboard://room/${roomId}?key=${roomKey}`)).toEqual(
      { ok: false, code: "collab_key_in_query" },
    );
  });
});

describe("room id entropy and reservation", () => {
  it("creates 192-bit URL-safe room ids", () => {
    const id = createRoomId();
    expect(id).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(isRoomId(id)).toBe(true);
  });

  it("reserves room ids with the signaling worker", async () => {
    const fetchMock = vi.fn(async () => ({ status: 201 }));
    const result = await reserveRoomId("https://collab.example.com", roomId, {
      fetch: fetchMock,
    });

    expect(result).toEqual({ status: "reserved" });
    expect(fetchMock).toHaveBeenCalledWith(
      `https://collab.example.com${ROOM_RESERVATION_PATH}`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ roomId }),
      }),
    );
  });

  it("reports collisions and treats network failures as unavailable", async () => {
    const collision = vi.fn(async () => ({ status: 409 }));
    expect(
      await reserveRoomId("https://collab.example.com", roomId, {
        fetch: collision,
      }),
    ).toEqual({ status: "collision" });

    const failure = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(
      await reserveRoomId("https://collab.example.com", roomId, {
        fetch: failure,
      }),
    ).toEqual({ status: "unavailable" });
  });

  it("retries reserved rooms after collisions and falls back locally", async () => {
    const statuses = [409, 201];
    const fetchMock = vi.fn(async () => ({ status: statuses.shift() ?? 201 }));
    const reserved = await createReservedRoom("https://collab.example.com", {
      fetch: fetchMock,
    });
    expect(reserved.reserved).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const offline = vi.fn(async () => {
      throw new Error("offline");
    });
    const fallback = await createReservedRoom("https://collab.example.com", {
      fetch: offline,
    });
    expect(fallback.reserved).toBe(false);
    expect(isRoomId(fallback.room.roomId)).toBe(true);
  });

  it("rejects invalid room ids before calling the worker", async () => {
    const fetchMock = vi.fn(async () => ({ status: 201 }));
    await expect(
      reserveRoomId("https://collab.example.com", "short", { fetch: fetchMock }),
    ).rejects.toThrow("collab_invalid_room_id");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

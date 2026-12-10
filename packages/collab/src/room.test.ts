import { describe, expect, it } from "vitest";
import {
  buildRoomUrl,
  normalizeBaseUrl,
  parseRoomInput,
  parseRoomInputResult,
  signalingUrl,
} from "./room";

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

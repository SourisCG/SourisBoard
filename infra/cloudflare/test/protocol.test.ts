import { describe, expect, it } from "vitest";
import {
  MAX_MESSAGE_BYTES,
  PING_RATE_LIMIT,
  ROOM_RESERVATION_TTL_MS,
  SOCKET_IDLE_TIMEOUT_MS,
  SUBSCRIBE_RATE_LIMIT,
  SYNC_RATE_LIMIT,
  SYNC_RATE_WINDOW_MS,
  UNSUBSCRIBE_RATE_LIMIT,
  consumePingRate,
  consumePublishRate,
  consumeSubscribeRate,
  consumeSyncRate,
  consumeUnsubscribeRate,
  createPublishRateState,
  evaluateRoomReservation,
  isSocketIdle,
  isValidRoomId,
  isValidRoomTopic,
  parseClientMessage,
  roomIdFromPath,
  subscribersForTopic,
  updateSubscriptions,
} from "../src/protocol";

const roomId = "0123456789abcdef0123";
const otherRoomId = "abcdef0123456789abcd";

describe("room id validation", () => {
  it("accepts URL-safe room ids of 16 to 128 characters", () => {
    expect(isValidRoomId("a".repeat(16))).toBe(true);
    expect(isValidRoomId("a".repeat(128))).toBe(true);
    expect(isValidRoomId("0123456789abcDEF_-")).toBe(true);
  });

  it("rejects short, long, or unsafe room ids", () => {
    expect(isValidRoomId("a".repeat(15))).toBe(false);
    expect(isValidRoomId("a".repeat(129))).toBe(false);
    expect(isValidRoomId("0123456789abcde/")).toBe(false);
    expect(isValidRoomId("0123456789abcde ")).toBe(false);
    expect(isValidRoomId(42)).toBe(false);
  });

  it("only accepts the room's own topic", () => {
    expect(isValidRoomTopic(roomId, roomId)).toBe(true);
    expect(isValidRoomTopic(otherRoomId, roomId)).toBe(false);
    expect(isValidRoomTopic(`${roomId}-other`, roomId)).toBe(false);
  });
});

describe("client message parsing", () => {
  it("parses ping messages", () => {
    expect(parseClientMessage('{"type":"ping"}')).toEqual({
      ok: true,
      message: { type: "ping" },
    });
  });

  it("parses subscribe and unsubscribe messages", () => {
    expect(
      parseClientMessage(JSON.stringify({ type: "subscribe", topics: [roomId] })),
    ).toEqual({
      ok: true,
      message: { type: "subscribe", topics: [roomId] },
    });
    expect(
      parseClientMessage(JSON.stringify({ type: "unsubscribe", topics: [roomId] })),
    ).toEqual({
      ok: true,
      message: { type: "unsubscribe", topics: [roomId] },
    });
  });

  it("preserves publish fields and data", () => {
    const parsed = parseClientMessage(
      JSON.stringify({
        type: "publish",
        topic: roomId,
        data: { type: "announce", from: "peer-a" },
        clients: 99,
      }),
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.type === "publish") {
      expect(parsed.message.topic).toBe(roomId);
      expect(parsed.message.data).toEqual({
        type: "announce",
        from: "peer-a",
      });
      expect(parsed.message.clients).toBe(99);
    }
  });

  it("rejects malformed JSON with 1003", () => {
    expect(parseClientMessage("{")).toEqual({
      ok: false,
      code: 1003,
      reason: "invalid-json",
    });
  });

  it("rejects binary messages with 1003", () => {
    expect(parseClientMessage(new ArrayBuffer(8))).toEqual({
      ok: false,
      code: 1003,
      reason: "unsupported-binary",
    });
  });

  it("rejects unknown message types with 1008", () => {
    expect(parseClientMessage('{"type":"broadcast"}')).toEqual({
      ok: false,
      code: 1008,
      reason: "invalid-message",
    });
  });

  it("rejects publish messages without a string topic or data", () => {
    expect(parseClientMessage(JSON.stringify({ type: "publish", data: "x" }))).toEqual({
      ok: false,
      code: 1008,
      reason: "invalid-message",
    });
    expect(
      parseClientMessage(JSON.stringify({ type: "publish", topic: roomId })),
    ).toEqual({ ok: false, code: 1008, reason: "invalid-message" });
  });

  it("rejects oversized messages with 1009", () => {
    const oversized = JSON.stringify({
      type: "ping",
      padding: "x".repeat(MAX_MESSAGE_BYTES),
    });
    expect(parseClientMessage(oversized)).toEqual({
      ok: false,
      code: 1009,
      reason: "message-too-large",
    });
  });

  it("rejects malformed topic lists", () => {
    expect(
      parseClientMessage(JSON.stringify({ type: "subscribe", topics: [roomId, 7] })),
    ).toEqual({ ok: false, code: 1008, reason: "invalid-message" });
    expect(
      parseClientMessage(
        JSON.stringify({
          type: "subscribe",
          topics: Array.from({ length: 9 }, () => roomId),
        }),
      ),
    ).toEqual({ ok: false, code: 1008, reason: "invalid-message" });
  });
});

describe("topic subscriptions", () => {
  it("subscribes only to the room topic", () => {
    expect(updateSubscriptions([], [roomId], roomId, "subscribe")).toEqual({
      ok: true,
      topics: [roomId],
    });
  });

  it("deduplicates subscriptions", () => {
    expect(updateSubscriptions([roomId], [roomId], roomId, "subscribe")).toEqual({
      ok: true,
      topics: [roomId],
    });
  });

  it("rejects topics outside the room", () => {
    expect(updateSubscriptions([], [otherRoomId], roomId, "subscribe")).toEqual({
      ok: false,
      code: 1008,
      reason: "invalid-topic",
    });
  });

  it("unsubscribes from the room topic", () => {
    expect(updateSubscriptions([roomId], [roomId], roomId, "unsubscribe")).toEqual({
      ok: true,
      topics: [],
    });
  });
});

describe("fan-out", () => {
  const clients = [
    { id: "sender", topics: [roomId] },
    { id: "listener", topics: [roomId] },
    { id: "other", topics: [otherRoomId] },
    { id: "idle", topics: [] },
  ];

  it("selects every subscriber of the topic, including the sender", () => {
    expect(subscribersForTopic(clients, roomId).map((client) => client.id)).toEqual([
      "sender",
      "listener",
    ]);
  });

  it("selects nobody for a topic with no subscribers", () => {
    expect(subscribersForTopic(clients, "zzzzzzzzzzzzzzzz")).toEqual([]);
  });
});

describe("publish rate limiting", () => {
  it("allows up to the limit in a window and then denies", () => {
    let state = createPublishRateState(1000);
    for (let index = 0; index < 2; index += 1) {
      const result = consumePublishRate(state, 1000 + index, 2, 1000);
      expect(result.allowed).toBe(true);
      state = result.state;
    }
    expect(consumePublishRate(state, 1002, 2, 1000).allowed).toBe(false);
  });

  it("resets after the window", () => {
    const state = { windowStart: 1000, count: 2 };
    expect(consumePublishRate(state, 2000, 2, 1000)).toEqual({
      allowed: true,
      state: { windowStart: 2000, count: 1 },
    });
  });
});

describe("control message rate limiting", () => {
  it("limits ping, subscribe, and unsubscribe per connection", () => {
    const now = 5_000;
    let ping = createPublishRateState(now);
    let subscribe = createPublishRateState(now);
    let unsubscribe = createPublishRateState(now);

    for (let index = 0; index < PING_RATE_LIMIT; index += 1) {
      const result = consumePingRate(ping, now);
      expect(result.allowed).toBe(true);
      ping = result.state;
    }
    expect(consumePingRate(ping, now).allowed).toBe(false);

    for (let index = 0; index < SUBSCRIBE_RATE_LIMIT; index += 1) {
      const result = consumeSubscribeRate(subscribe, now);
      expect(result.allowed).toBe(true);
      subscribe = result.state;
    }
    expect(consumeSubscribeRate(subscribe, now).allowed).toBe(false);

    for (let index = 0; index < UNSUBSCRIBE_RATE_LIMIT; index += 1) {
      const result = consumeUnsubscribeRate(unsubscribe, now);
      expect(result.allowed).toBe(true);
      unsubscribe = result.state;
    }
    expect(consumeUnsubscribeRate(unsubscribe, now).allowed).toBe(false);
  });

  it("resets control limits after the window", () => {
    const state = { windowStart: 1_000, count: PING_RATE_LIMIT };
    expect(consumePingRate(state, 1_000 + 10_000).allowed).toBe(true);
  });
});

describe("sync message rate limiting", () => {
  it("allows 90 messages in 1s and rejects the 91st", () => {
    expect(SYNC_RATE_LIMIT).toBe(90);
    expect(SYNC_RATE_WINDOW_MS).toBe(1_000);

    const now = 1_000;
    let state = createPublishRateState(now);
    for (let index = 0; index < 90; index += 1) {
      const result = consumeSyncRate(state, now);
      expect(result.allowed).toBe(true);
      state = result.state;
    }
    expect(consumeSyncRate(state, now).allowed).toBe(false);
    expect(consumeSyncRate(state, now + SYNC_RATE_WINDOW_MS).allowed).toBe(true);
  });
});

describe("idle socket detection", () => {
  it("treats stale and invalid activity as idle", () => {
    const now = 100_000;
    expect(isSocketIdle(now - SOCKET_IDLE_TIMEOUT_MS, now)).toBe(false);
    expect(isSocketIdle(now - SOCKET_IDLE_TIMEOUT_MS - 1, now)).toBe(true);
    expect(isSocketIdle(Number.NaN, now)).toBe(true);
  });
});

describe("room id from path", () => {
  it("reads the last path segment", () => {
    expect(roomIdFromPath(`/signal/${roomId}`)).toBe(roomId);
    expect(roomIdFromPath(`/signal/${roomId}/`)).toBe(roomId);
  });

  it("returns null for invalid paths", () => {
    expect(roomIdFromPath("/signal/short")).toBeNull();
    expect(roomIdFromPath("/")).toBeNull();
  });
});

describe("room reservations", () => {
  it("reserves unused, expired, and invalid entries", () => {
    const now = 1_000_000;
    expect(evaluateRoomReservation(undefined, now)).toBe("reserved");
    expect(evaluateRoomReservation(Number.NaN, now)).toBe("reserved");
    expect(evaluateRoomReservation(now - ROOM_RESERVATION_TTL_MS - 1, now)).toBe(
      "reserved",
    );
  });

  it("reports a collision for a live reservation", () => {
    const now = 1_000_000;
    expect(evaluateRoomReservation(now - 1, now)).toBe("exists");
    expect(evaluateRoomReservation(now, now)).toBe("exists");
  });
});

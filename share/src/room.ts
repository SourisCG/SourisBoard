import { buildRoomUrl, isLocalDevHostname, parseRoomInput } from "@souris/collab";
import type { RoomInfo } from "@souris/collab";

export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
export const MAX_ROOM_KEY_LENGTH = 1024;

export interface ValidShareLink {
  status: "valid";
  room: RoomInfo;
  roomId: string;
  canonicalUrl: string;
}

export type InvalidShareReason = "path" | "key" | "query-key" | "insecure" | "parse";

export interface InvalidShareLink {
  status: "invalid";
  reason: InvalidShareReason;
  roomId: string | null;
}

export type ShareLink = ValidShareLink | InvalidShareLink;

export interface ShareLocation {
  href: string;
  origin: string;
  pathname: string;
  hash: string;
}

export function parseShareLocation(location: ShareLocation): ShareLink {
  const match = /^\/r\/([A-Za-z0-9_-]{16,128})\/?$/.exec(location.pathname);
  if (!match) {
    return { status: "invalid", reason: "path", roomId: null };
  }

  const roomId = match[1];
  if (!roomId) {
    return { status: "invalid", reason: "path", roomId: null };
  }

  let url: URL;
  try {
    url = new URL(location.href);
  } catch {
    return { status: "invalid", reason: "parse", roomId };
  }

  if (url.searchParams.has("key")) {
    return { status: "invalid", reason: "query-key", roomId };
  }
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && isLocalDevHostname(url.hostname))
  ) {
    return { status: "invalid", reason: "insecure", roomId };
  }

  let key = location.hash.startsWith("#") ? location.hash.slice(1) : location.hash;
  try {
    key = decodeURIComponent(key);
  } catch {}

  if (!key || key.length > MAX_ROOM_KEY_LENGTH || /\s/.test(key)) {
    return { status: "invalid", reason: "key", roomId };
  }

  let room: RoomInfo | null;
  try {
    room = parseRoomInput(location.href);
  } catch {
    return { status: "invalid", reason: "parse", roomId };
  }

  if (!room) {
    return { status: "invalid", reason: "parse", roomId };
  }

  let canonicalUrl = `${location.origin}/r/${roomId}#${key}`;
  try {
    canonicalUrl = String(buildRoomUrl(location.origin, room));
  } catch {
    canonicalUrl = `${location.origin}/r/${roomId}#${key}`;
  }

  return { status: "valid", room, roomId, canonicalUrl };
}

import type { Awareness } from "y-protocols/awareness";

export type CollabUserState = "active" | "away" | "idle";

export interface CollabColor {
  background: string;
  stroke: string;
}

export interface CollabUser {
  id?: string;
  name: string;
  color?: string | CollabColor;
  avatarUrl?: string;
  state?: CollabUserState;
}

export interface PresenceUser {
  id?: string;
  name: string;
  color?: string;
  avatarUrl?: string;
  state?: CollabUserState;
}

export function colorToHex(
  color: string | CollabColor | undefined,
): string | undefined {
  if (typeof color === "string") {
    const trimmed = color.trim();
    return trimmed ? trimmed : undefined;
  }
  if (color) {
    return color.stroke || color.background || undefined;
  }
  return undefined;
}

export function normalizeCollabUser(user: CollabUser): PresenceUser {
  const name = user.name.trim() || "Guest";
  const color = colorToHex(user.color);
  const normalized: PresenceUser = { name };
  if (user.id) {
    normalized.id = user.id;
  }
  if (color) {
    normalized.color = color;
  }
  if (user.avatarUrl) {
    normalized.avatarUrl = user.avatarUrl;
  }
  if (user.state) {
    normalized.state = user.state;
  }
  return normalized;
}

export function setLocalCollabUser(
  awareness: Awareness,
  user: CollabUser,
): PresenceUser {
  const normalized = normalizeCollabUser(user);
  awareness.setLocalStateField("user", normalized);
  return normalized;
}

import { normalizeBaseUrl } from "@souris/collab/room";

import { invoke, isTauri } from "@/shared/lib/tauri";

export const COLLAB_BASE_URL_STORAGE_KEY = "sourisboard.collab.baseUrl";
export const COLLAB_IDENTITY_STORAGE_KEY = "sourisboard.collab.identity";
export const COLLAB_BASE_URL_CHANGED_EVENT = "sourisboard:collab-base-url";
export const COLLAB_IDENTITY_CHANGED_EVENT = "sourisboard:collab-identity";
export const MAX_COLLAB_IDENTITY_NAME_LENGTH = 40;

const ENV_BASE_URL = (
  import.meta.env.VITE_COLLAB_BASE_URL as string | undefined
)?.trim();

export const IDENTITY_COLORS = [
  "#9327ff",
  "#00b5ff",
  "#f7931e",
  "#48a982",
  "#fb006d",
  "#7e1fe0",
  "#0092d6",
  "#c96f0d",
] as const;

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

export interface LocalCollabIdentity {
  id: string;
  name: string;
  color: string;
}

export interface SaveLocalCollabIdentityInput {
  name: string;
  color?: string;
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

function removeStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {}
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
  }
  return bytes;
}

function randomId(): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }
  return Array.from(randomBytes(16), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function randomGuestNumber(): number {
  const [byte = 0, second = 0] = randomBytes(2);
  return ((byte << 8) | second) % 10000;
}

export function getLocalCollabIdentity(): LocalCollabIdentity {
  const stored = readStorage(COLLAB_IDENTITY_STORAGE_KEY);
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as Partial<LocalCollabIdentity>;
      if (
        typeof parsed.id === "string" &&
        parsed.id &&
        typeof parsed.name === "string" &&
        parsed.name.trim() &&
        typeof parsed.color === "string" &&
        parsed.color
      ) {
        return {
          id: parsed.id,
          name: parsed.name.trim().slice(0, MAX_COLLAB_IDENTITY_NAME_LENGTH),
          color: parsed.color,
        };
      }
    } catch {}
  }

  const [colorByte = 0] = randomBytes(1);
  const identity: LocalCollabIdentity = {
    id: randomId(),
    name: `Guest ${String(randomGuestNumber()).padStart(4, "0")}`,
    color: IDENTITY_COLORS[colorByte % IDENTITY_COLORS.length] ?? IDENTITY_COLORS[0],
  };
  writeStorage(COLLAB_IDENTITY_STORAGE_KEY, JSON.stringify(identity));
  return identity;
}

export function saveLocalCollabIdentity(
  input: SaveLocalCollabIdentityInput,
): LocalCollabIdentity {
  const current = getLocalCollabIdentity();
  const trimmedName = input.name.trim().slice(0, MAX_COLLAB_IDENTITY_NAME_LENGTH);
  const candidateColor = input.color?.trim();
  const identity: LocalCollabIdentity = {
    id: current.id,
    name: trimmedName || current.name,
    color:
      candidateColor && HEX_COLOR_PATTERN.test(candidateColor)
        ? candidateColor
        : current.color,
  };
  writeStorage(COLLAB_IDENTITY_STORAGE_KEY, JSON.stringify(identity));
  window.dispatchEvent(new Event(COLLAB_IDENTITY_CHANGED_EVENT));
  if (isTauri) {
    persistCollabSettingsToBackend().catch(() => {});
  }
  return identity;
}

export function isValidCollabBaseUrl(value: string): boolean {
  try {
    normalizeBaseUrl(value);
    return true;
  } catch {
    return false;
  }
}

export function getCollabBaseUrlInput(): string {
  const stored = readStorage(COLLAB_BASE_URL_STORAGE_KEY);
  if (stored !== null) {
    return stored;
  }
  return ENV_BASE_URL ?? "";
}

export function getCollabBaseUrl(): string | null {
  const value = getCollabBaseUrlInput().trim();
  if (!value) {
    return null;
  }
  try {
    return normalizeBaseUrl(value);
  } catch {
    return null;
  }
}

export function saveCollabBaseUrl(value: string): string {
  const normalized = normalizeBaseUrl(value);
  writeStorage(COLLAB_BASE_URL_STORAGE_KEY, normalized);
  window.dispatchEvent(new Event(COLLAB_BASE_URL_CHANGED_EVENT));
  if (isTauri) {
    persistCollabSettingsToBackend().catch(() => {});
  }
  return normalized;
}

export function clearCollabBaseUrl(): void {
  removeStorage(COLLAB_BASE_URL_STORAGE_KEY);
  window.dispatchEvent(new Event(COLLAB_BASE_URL_CHANGED_EVENT));
}

interface AppSettingsPayload {
  baseUrl: string | null;
  identity: LocalCollabIdentity | null;
}

export async function hydrateCollabSettingsFromBackend(): Promise<void> {
  if (!isTauri) {
    return;
  }
  const { invoke: tauriInvoke } = await import("@tauri-apps/api/core");
  const settings = await tauriInvoke<AppSettingsPayload>("get_app_settings");
  if (settings.baseUrl) {
    writeStorage(COLLAB_BASE_URL_STORAGE_KEY, settings.baseUrl);
    window.dispatchEvent(new Event(COLLAB_BASE_URL_CHANGED_EVENT));
  }
  if (settings.identity) {
    writeStorage(
      COLLAB_IDENTITY_STORAGE_KEY,
      JSON.stringify(settings.identity),
    );
    window.dispatchEvent(new Event(COLLAB_IDENTITY_CHANGED_EVENT));
  }
}

export async function persistCollabSettingsToBackend(): Promise<void> {
  if (!isTauri) {
    return;
  }
  await invoke("save_app_settings", {
    settings: {
      baseUrl: getCollabBaseUrl(),
      identity: getLocalCollabIdentity(),
    },
  });
}

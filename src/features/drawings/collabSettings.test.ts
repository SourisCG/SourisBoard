import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as collabSettings from "@/features/drawings/collabSettings";
import {
  clearCollabBaseUrl,
  COLLAB_BASE_URL_CHANGED_EVENT,
  COLLAB_BASE_URL_STORAGE_KEY,
  COLLAB_IDENTITY_STORAGE_KEY,
  getCollabBaseUrl,
  getCollabBaseUrlInput,
  getLocalCollabIdentity,
  isValidCollabBaseUrl,
  saveCollabBaseUrl,
} from "@/features/drawings/collabSettings";
import type { LocalCollabIdentity } from "@/features/drawings/collabSettings";

const invokeMock = vi.hoisted(() =>
  vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

type CollabSettingsAsyncExports = {
  hydrateCollabSettingsFromBackend?: () => Promise<void>;
  persistCollabSettingsToBackend?: () => Promise<void>;
};

async function loadCollabSettingsModule(): Promise<CollabSettingsAsyncExports> {
  return (await import(
    "@/features/drawings/collabSettings"
  )) as unknown as CollabSettingsAsyncExports;
}

function enterTauri(): void {
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
}

function leaveTauri(): void {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
}

const COLLAB_IDENTITY_CHANGED_EVENT = "sourisboard:collab-identity";

type SaveLocalCollabIdentity = {
  (identity: LocalCollabIdentity): LocalCollabIdentity;
  length: number;
};

function getSaveLocalCollabIdentity(): SaveLocalCollabIdentity | undefined {
  return (
    collabSettings as unknown as {
      saveLocalCollabIdentity?: SaveLocalCollabIdentity;
    }
  ).saveLocalCollabIdentity;
}

function callSaveIdentity(
  save: SaveLocalCollabIdentity,
  identity: LocalCollabIdentity,
): LocalCollabIdentity {
  if (save.length >= 2) {
    const saveWithArguments = save as unknown as (
      name: string,
      color: string,
    ) => LocalCollabIdentity;
    return saveWithArguments(identity.name, identity.color);
  }
  return save(identity);
}

beforeEach(() => {
  leaveTauri();
  vi.resetModules();
  invokeMock.mockReset();
  localStorage.clear();
});

afterEach(() => {
  leaveTauri();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("isValidCollabBaseUrl", () => {
  it.each([
    "https://collab.example.com",
    "http://localhost:8787",
    "http://127.0.0.1:8787",
    "https://example.com/path/ignored",
    "  https://example.com  ",
  ])("accepts %s", (value) => {
    expect(isValidCollabBaseUrl(value)).toBe(true);
  });

  it.each([
    "",
    "   ",
    "collab.example.com",
    "ftp://collab.example.com",
    "mailto:admin@example.com",
    "http://collab.example.com",
    "ws://collab.example.com",
    "wss://collab.example.com",
    "https://",
    "not a url",
    "javascript:alert(1)",
  ])("rejects %s", (value) => {
    expect(isValidCollabBaseUrl(value)).toBe(false);
  });
});

describe("collaboration base URL storage", () => {
  it("saves a normalized origin and dispatches a change event", () => {
    const listener = vi.fn();
    window.addEventListener(COLLAB_BASE_URL_CHANGED_EVENT, listener);

    const normalized = saveCollabBaseUrl(
      "  https://collab.example.com/some/path?x=1#hash  ",
    );

    expect(normalized).toBe("https://collab.example.com");
    expect(localStorage.getItem(COLLAB_BASE_URL_STORAGE_KEY)).toBe(
      "https://collab.example.com",
    );
    expect(getCollabBaseUrlInput()).toBe("https://collab.example.com");
    expect(getCollabBaseUrl()).toBe("https://collab.example.com");
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener(COLLAB_BASE_URL_CHANGED_EVENT, listener);
  });

  it("returns null for a missing, blank, or invalid configured URL", () => {
    expect(getCollabBaseUrl()).toBeNull();

    localStorage.setItem(COLLAB_BASE_URL_STORAGE_KEY, "   ");
    expect(getCollabBaseUrl()).toBeNull();

    localStorage.setItem(COLLAB_BASE_URL_STORAGE_KEY, "ftp://example.com");
    expect(getCollabBaseUrl()).toBeNull();
    expect(getCollabBaseUrlInput()).toBe("ftp://example.com");
  });

  it("clears the stored value and dispatches a change event", () => {
    saveCollabBaseUrl("https://collab.example.com");
    const listener = vi.fn();
    window.addEventListener(COLLAB_BASE_URL_CHANGED_EVENT, listener);

    clearCollabBaseUrl();

    expect(localStorage.getItem(COLLAB_BASE_URL_STORAGE_KEY)).toBeNull();
    expect(getCollabBaseUrl()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener(COLLAB_BASE_URL_CHANGED_EVENT, listener);
  });

  it("swallows storage failures", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    expect(getCollabBaseUrlInput()).toBe("");
    expect(getCollabBaseUrl()).toBeNull();
    expect(() => saveCollabBaseUrl("https://collab.example.com")).not.toThrow();
    expect(() => clearCollabBaseUrl()).not.toThrow();
  });
});

describe("getLocalCollabIdentity", () => {
  it("generates, persists, and reuses a guest identity", () => {
    const first = getLocalCollabIdentity();

    expect(first.id).toBeTruthy();
    expect(first.name).toMatch(/^Guest \d{4}$/);
    expect(first.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(localStorage.getItem(COLLAB_IDENTITY_STORAGE_KEY)).toBeTruthy();

    expect(getLocalCollabIdentity()).toEqual(first);
  });

  it("loads a stored identity, trimming the name to the allowed length", () => {
    localStorage.setItem(
      COLLAB_IDENTITY_STORAGE_KEY,
      JSON.stringify({
        id: "user-1",
        name: `  ${"A".repeat(50)}  `,
        color: "#123456",
      }),
    );

    const identity = getLocalCollabIdentity();

    expect(identity.id).toBe("user-1");
    expect(identity.name).toBe("A".repeat(40));
    expect(identity.color).toBe("#123456");
  });

  it.each([
    ["invalid JSON", "{nope"],
    ["missing id", JSON.stringify({ name: "Alice", color: "#123456" })],
    ["blank name", JSON.stringify({ id: "u", name: "   ", color: "#123456" })],
    ["missing color", JSON.stringify({ id: "u", name: "Alice" })],
    ["non-string fields", JSON.stringify({ id: 1, name: 2, color: 3 })],
  ])("regenerates an identity for %s", (_label, stored) => {
    localStorage.setItem(COLLAB_IDENTITY_STORAGE_KEY, stored);

    const identity = getLocalCollabIdentity();

    expect(identity.id).not.toBe("u");
    expect(identity.name).toMatch(/^Guest \d{4}$/);
    expect(identity.color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("still returns an identity when storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    const identity = getLocalCollabIdentity();

    expect(identity.id).toBeTruthy();
    expect(identity.name).toMatch(/^Guest \d{4}$/);
  });

  it("falls back to random bytes when randomUUID is unavailable", () => {
    vi.stubGlobal("crypto", {
      getRandomValues: (bytes: Uint8Array) => {
        bytes.fill(7);
        return bytes;
      },
    });

    const identity = getLocalCollabIdentity();

    expect(identity.id).toBe("07".repeat(16));
    expect(identity.name).toMatch(/^Guest \d{4}$/);
  });
});

describe("saveLocalCollabIdentity", () => {
  it("persists a custom display name and color and dispatches a change event", () => {
    const save = getSaveLocalCollabIdentity();
    expect(typeof save).toBe("function");

    const initial = getLocalCollabIdentity();
    const listener = vi.fn();
    window.addEventListener(COLLAB_IDENTITY_CHANGED_EVENT, listener);

    const saved = callSaveIdentity(save as SaveLocalCollabIdentity, {
      ...initial,
      name: "  Ada Lovelace  ",
      color: "#00b5ff",
    });

    expect(saved.id).toBe(initial.id);
    expect(saved.name).toBe("Ada Lovelace");
    expect(saved.color).toBe("#00b5ff");
    expect(localStorage.getItem(COLLAB_IDENTITY_STORAGE_KEY)).toBe(
      JSON.stringify(saved),
    );
    expect(getLocalCollabIdentity()).toEqual(saved);
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener(COLLAB_IDENTITY_CHANGED_EVENT, listener);
  });

  it("clamps a long display name to 40 characters", () => {
    const save = getSaveLocalCollabIdentity();
    expect(typeof save).toBe("function");

    const initial = getLocalCollabIdentity();
    const saved = callSaveIdentity(save as SaveLocalCollabIdentity, {
      ...initial,
      name: "A".repeat(80),
      color: initial.color,
    });

    expect(saved.name).toBe("A".repeat(40));
    expect(getLocalCollabIdentity().name).toBe("A".repeat(40));
  });

  it("keeps the identity id when only the display name and color change", () => {
    const save = getSaveLocalCollabIdentity();
    expect(typeof save).toBe("function");

    const initial = getLocalCollabIdentity();
    const saved = callSaveIdentity(save as SaveLocalCollabIdentity, {
      ...initial,
      name: "Grace Hopper",
      color: "#fb006d",
    });

    expect(saved.id).toBe(initial.id);
    expect(getLocalCollabIdentity().id).toBe(initial.id);
  });
});

describe("collaboration settings backend bridge", () => {
  const backendIdentity: LocalCollabIdentity = {
    id: "user-1",
    name: "Ada Lovelace",
    color: "#00b5ff",
  };

  it("hydrates localStorage from get_app_settings in Tauri", async () => {
    enterTauri();
    const { hydrateCollabSettingsFromBackend } =
      await loadCollabSettingsModule();

    expect(typeof hydrateCollabSettingsFromBackend).toBe("function");

    invokeMock.mockResolvedValueOnce({
      baseUrl: "https://collab.example.com",
      identity: backendIdentity,
    });

    await hydrateCollabSettingsFromBackend!();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("get_app_settings");
    expect(localStorage.getItem(COLLAB_BASE_URL_STORAGE_KEY)).toBe(
      "https://collab.example.com",
    );
    expect(localStorage.getItem(COLLAB_IDENTITY_STORAGE_KEY)).toBe(
      JSON.stringify(backendIdentity),
    );
    expect(getCollabBaseUrl()).toBe("https://collab.example.com");
    expect(getLocalCollabIdentity()).toEqual(backendIdentity);
  });

  it("persists the current collab settings with save_app_settings in Tauri", async () => {
    enterTauri();
    const { persistCollabSettingsToBackend } = await loadCollabSettingsModule();

    expect(typeof persistCollabSettingsToBackend).toBe("function");

    saveCollabBaseUrl("https://collab.example.com");
    localStorage.setItem(
      COLLAB_IDENTITY_STORAGE_KEY,
      JSON.stringify(backendIdentity),
    );
    invokeMock.mockResolvedValueOnce(undefined);

    await persistCollabSettingsToBackend!();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("save_app_settings", {
      settings: {
        baseUrl: "https://collab.example.com",
        identity: backendIdentity,
      },
    });
  });

  it("leaves localStorage untouched outside Tauri without invoking IPC", async () => {
    const { hydrateCollabSettingsFromBackend, persistCollabSettingsToBackend } =
      await loadCollabSettingsModule();

    saveCollabBaseUrl("https://local.example.com");
    localStorage.setItem(
      COLLAB_IDENTITY_STORAGE_KEY,
      JSON.stringify(backendIdentity),
    );

    await hydrateCollabSettingsFromBackend!();
    await persistCollabSettingsToBackend!();

    expect(invokeMock).not.toHaveBeenCalled();
    expect(getCollabBaseUrl()).toBe("https://local.example.com");
    expect(getLocalCollabIdentity()).toEqual(backendIdentity);
  });

  it("keeps working when the backend has no stored settings", async () => {
    enterTauri();
    const { hydrateCollabSettingsFromBackend } =
      await loadCollabSettingsModule();

    invokeMock.mockResolvedValueOnce({ baseUrl: null, identity: null });

    await hydrateCollabSettingsFromBackend!();

    expect(invokeMock).toHaveBeenCalledWith("get_app_settings");
    expect(getCollabBaseUrl()).toBeNull();
  });
});

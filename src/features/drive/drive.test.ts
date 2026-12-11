import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as TauriModule from "@/shared/lib/tauri";

const tauriState = vi.hoisted(() => ({ isTauri: false }));
const invokeMock = vi.hoisted(() =>
  vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
);
const listenMock = vi.hoisted(() =>
  vi.fn<(event: string, handler: (payload: unknown) => void) => Promise<() => void>>(),
);

vi.mock("@/shared/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof TauriModule>();

  return {
    ...actual,
    invoke: invokeMock,
    get isTauri() {
      return tauriState.isTauri;
    },
  };
});

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import {
  DRIVE_CLIENT_ID_STORAGE_KEY,
  DRIVE_ERROR_CODES,
  driveApi,
  driveErrorCode,
  driveErrorKey,
  driveSelectionEquals,
  driveSelectionState,
  driveSettingsStorage,
  formatDriveBytes,
  formatDriveDate,
  normalizeDriveSelection,
  onDriveConflict,
  onDriveDone,
  onDriveError,
  onDriveProgress,
  parseDriveBytes,
  subscribeToDriveEvents,
} from "@/features/drive/drive";

beforeEach(() => {
  tauriState.isTauri = false;
  invokeMock.mockReset();
  listenMock.mockReset();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  tauriState.isTauri = false;
  localStorage.clear();
});

describe("driveErrorCode", () => {
  it("prefers a trimmed code from object payloads", () => {
    expect(driveErrorCode({ code: "  rate_limited  " })).toBe("rate_limited");
    expect(driveErrorCode({ code: "oauth_cancelled", message: "ignored" })).toBe(
      "oauth_cancelled",
    );
  });

  it("extracts known prefixes from strings and Error messages", () => {
    expect(driveErrorCode("rate_limited: slow down")).toBe("rate_limited");
    expect(driveErrorCode("not_connected: no account")).toBe("not_connected");
    expect(driveErrorCode(new Error("token_expired: refresh failed"))).toBe(
      "token_expired",
    );
  });

  it("keeps unknown prefixed strings and falls back to generic values", () => {
    expect(driveErrorCode("something_else: detail")).toBe("something_else: detail");
    expect(driveErrorCode({ code: "   " })).toBe("generic");
    expect(driveErrorCode(42)).toBe("generic");
    expect(driveErrorCode(null)).toBe("generic");
  });
});

describe("driveErrorKey", () => {
  it.each([
    ["not_connected", "driveNotConnected"],
    ["missing_client_id", "driveMissingClientId"],
    ["oauth_cancelled", "oauthCancelled"],
    ["oauth_state_mismatch", "oauthStateMismatch"],
    ["token_expired", "tokenExpired"],
    ["rate_limited", "rateLimited"],
    ["forbidden", "forbidden"],
    ["drive_error", "driveError"],
    ["sync_in_progress", "syncInProgress"],
    ["content_conflict", "contentConflict"],
    ["io_error", "ioError"],
    ["not_tauri", "notTauri"],
  ])("maps %s to %s", (code, key) => {
    expect(driveErrorKey(code)).toBe(key);
  });

  it("maps every declared drive error code", () => {
    for (const code of DRIVE_ERROR_CODES) {
      expect(driveErrorKey(code)).not.toBe("generic");
    }
  });

  it("falls back to generic for unknown values", () => {
    expect(driveErrorKey("unknown")).toBe("generic");
    expect(driveErrorKey(new Error("unknown"))).toBe("generic");
    expect(driveErrorKey(undefined)).toBe("generic");
  });
});

describe("driveSettingsStorage", () => {
  it("reads, writes, and clears the client id", () => {
    expect(driveSettingsStorage.getClientId()).toBeNull();

    driveSettingsStorage.setClientId("client-123");
    expect(localStorage.getItem(DRIVE_CLIENT_ID_STORAGE_KEY)).toBe("client-123");
    expect(driveSettingsStorage.getClientId()).toBe("client-123");

    driveSettingsStorage.clearClientId();
    expect(localStorage.getItem(DRIVE_CLIENT_ID_STORAGE_KEY)).toBeNull();
    expect(driveSettingsStorage.getClientId()).toBeNull();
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

    expect(driveSettingsStorage.getClientId()).toBeNull();
    expect(() => driveSettingsStorage.setClientId("client")).not.toThrow();
    expect(() => driveSettingsStorage.clearClientId()).not.toThrow();
  });
});

describe("drive selection helpers", () => {
  it("normalizes slashes, whitespace, empty values, and duplicates", () => {
    expect(
      normalizeDriveSelection([
        " notes ",
        "/drawings/",
        "notes\\assets\\a.png",
        "",
        "   ",
        "notes",
        "drawings",
        "notes/assets/a.png",
      ]),
    ).toEqual(["notes", "drawings", "notes/assets/a.png"]);
  });

  it("reports checked, indeterminate, and unchecked roots", () => {
    const paths = ["notes", "drawings/boards/a.md", "notes/../canvases"];

    expect(driveSelectionState(paths, "notes")).toBe("checked");
    expect(driveSelectionState(paths, "/drawings/")).toBe("indeterminate");
    expect(driveSelectionState(paths, "canvases")).toBe("unchecked");
    expect(driveSelectionState(paths, "notes2")).toBe("unchecked");
  });

  it("compares selections modulo slashes, duplicates, and order", () => {
    expect(
      driveSelectionEquals(
        ["notes", "/drawings/", "notes"],
        ["drawings", "notes"],
      ),
    ).toBe(true);
    expect(driveSelectionEquals(["notes"], ["notes", "drawings"])).toBe(false);
    expect(driveSelectionEquals([], ["notes"])).toBe(false);
  });
});

describe("drive byte and date formatting", () => {
  it("parses finite numeric and string values", () => {
    expect(parseDriveBytes(0)).toBe(0);
    expect(parseDriveBytes(1.5)).toBe(1.5);
    expect(parseDriveBytes(" 2048 ")).toBe(2048);
    expect(parseDriveBytes("1e3")).toBe(1000);
    expect(parseDriveBytes("abc")).toBeNull();
    expect(parseDriveBytes("")).toBeNull();
    expect(parseDriveBytes("   ")).toBeNull();
    expect(parseDriveBytes(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseDriveBytes(null)).toBeNull();
    expect(parseDriveBytes(undefined)).toBeNull();
  });

  it("formats bytes with the appropriate unit", () => {
    expect(formatDriveBytes(null)).toBeNull();
    expect(formatDriveBytes(undefined)).toBeNull();
    expect(formatDriveBytes("nope")).toBeNull();
    expect(formatDriveBytes(0)).toMatch(/0\s*byte/);
    expect(formatDriveBytes(-1024)).toMatch(/0\s*byte/);
    expect(formatDriveBytes(1024)).toMatch(/1\s*kB/);
    expect(formatDriveBytes(1536)).toMatch(/1[.,]5\s*kB/);
    expect(formatDriveBytes(1024 * 1024)).toMatch(/1\s*MB/);
    expect(formatDriveBytes("1073741824")).toMatch(/1\s*GB/);
    expect(formatDriveBytes(1024 ** 4)).toMatch(/1\s*TB/);
  });

  it("uses the requested locale", () => {
    expect(formatDriveBytes(1536, "es-ES")).toMatch(/1,5\s*kB/);
    expect(formatDriveBytes(1536, "en")).toMatch(/1\.5\s*kB/);
  });

  it("formats second, millisecond, numeric string, and ISO timestamps", () => {
    const seconds = Date.UTC(2024, 5, 15, 12, 0, 0) / 1000;
    const milliseconds = Date.UTC(2024, 5, 15, 12, 0, 0);

    expect(formatDriveDate(seconds)).toContain("2024");
    expect(formatDriveDate(milliseconds)).toContain("2024");
    expect(formatDriveDate(String(seconds))).toContain("2024");
    expect(formatDriveDate("2024-06-15T12:00:00.000Z")).toContain("2024");
    expect(formatDriveDate(seconds, "es-ES")).toContain("2024");
  });

  it("returns null for invalid dates", () => {
    expect(formatDriveDate(null)).toBeNull();
    expect(formatDriveDate(undefined)).toBeNull();
    expect(formatDriveDate("")).toBeNull();
    expect(formatDriveDate("not-a-date")).toBeNull();
    expect(formatDriveDate(Number.NaN)).toBeNull();
    expect(formatDriveDate(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("drive subscriptions", () => {
  it("does not subscribe outside Tauri", async () => {
    const stop = await subscribeToDriveEvents({
      onProgress: vi.fn(),
      onConflict: vi.fn(),
      onDone: vi.fn(),
      onError: vi.fn(),
    });

    expect(stop).toBeTypeOf("function");
    expect(() => stop()).not.toThrow();
    expect(listenMock).not.toHaveBeenCalled();
  });

  it("subscribes to all event channels and forwards payloads", async () => {
    tauriState.isTauri = true;
    const unsubscribers = [
      vi.fn<() => void>(),
      vi.fn<() => void>(),
      vi.fn<() => void>(),
      vi.fn<() => void>(),
    ];
    const handlers = new Map<string, (payload: unknown) => void>();
    let subscription = 0;

    listenMock.mockImplementation(async (event, handler) => {
      handlers.set(event, handler);
      const unsubscribe = unsubscribers[subscription];
      subscription += 1;
      return unsubscribe ?? vi.fn<() => void>();
    });

    const onProgress = vi.fn();
    const onConflict = vi.fn();
    const onDone = vi.fn();
    const onError = vi.fn();
    const stop = await subscribeToDriveEvents({
      onProgress,
      onConflict,
      onDone,
      onError,
    });

    expect(listenMock.mock.calls.map(([event]) => event)).toEqual([
      "drive://progress",
      "drive://conflict",
      "drive://done",
      "drive://error",
    ]);

    const progress = {
      phase: "upload",
      path: "notes/a.md",
      done: 1,
      total: 2,
    };
    const conflict = {
      path: "notes/a.md",
      conflictPath: "notes/a (conflict).md",
      reason: "both_modified",
    };
    const done = { uploaded: 1, downloaded: 2, conflicts: 0, errors: 0 };
    const error = { code: "rate_limited", message: "slow down" };

    handlers.get("drive://progress")?.({ payload: progress });
    handlers.get("drive://conflict")?.({ payload: conflict });
    handlers.get("drive://done")?.({ payload: done });
    handlers.get("drive://error")?.({ payload: error });

    expect(onProgress).toHaveBeenCalledWith(progress);
    expect(onConflict).toHaveBeenCalledWith(conflict);
    expect(onDone).toHaveBeenCalledWith(done);
    expect(onError).toHaveBeenCalledWith(error);

    stop();
    for (const unsubscribe of unsubscribers) {
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    }
  });

  it("exposes dedicated subscription helpers", async () => {
    tauriState.isTauri = true;
    listenMock.mockResolvedValue(vi.fn());

    await onDriveProgress(vi.fn());
    await onDriveConflict(vi.fn());
    await onDriveDone(vi.fn());
    await onDriveError(vi.fn());

    expect(listenMock.mock.calls.map(([event]) => event)).toEqual([
      "drive://progress",
      "drive://conflict",
      "drive://done",
      "drive://error",
    ]);
  });

  it("returns a no-op when the event bridge is unavailable", async () => {
    tauriState.isTauri = true;
    listenMock.mockRejectedValue(new Error("no event bridge"));

    const handler = vi.fn();
    const stop = await onDriveProgress(handler);

    expect(stop).toBeTypeOf("function");
    expect(() => stop()).not.toThrow();
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("driveApi", () => {
  it("forwards settings, connection, selection, sync, and conflict commands", async () => {
    invokeMock.mockResolvedValue(undefined);

    await driveApi.getSettings();
    await driveApi.setClientId("client-123");
    await driveApi.connect();
    await driveApi.disconnect();
    await driveApi.getStatus();
    await driveApi.status();
    await driveApi.getSelection();
    await driveApi.setSelection(["notes", "drawings"]);
    await driveApi.syncNow();
    await driveApi.getConflicts();
    await driveApi.resolveConflict("notes/a.md", "keepBoth");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "drive_get_settings");
    expect(invokeMock).toHaveBeenNthCalledWith(2, "drive_set_client_id", {
      clientId: "client-123",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, "drive_connect");
    expect(invokeMock).toHaveBeenNthCalledWith(4, "drive_disconnect");
    expect(invokeMock).toHaveBeenNthCalledWith(5, "drive_status");
    expect(invokeMock).toHaveBeenNthCalledWith(6, "drive_status");
    expect(invokeMock).toHaveBeenNthCalledWith(7, "drive_get_selection");
    expect(invokeMock).toHaveBeenNthCalledWith(8, "drive_set_selection", {
      paths: ["notes", "drawings"],
    });
    expect(invokeMock).toHaveBeenNthCalledWith(9, "drive_sync_now");
    expect(invokeMock).toHaveBeenNthCalledWith(10, "drive_get_conflicts");
    expect(invokeMock).toHaveBeenNthCalledWith(11, "drive_resolve_conflict", {
      path: "notes/a.md",
      resolution: "keepBoth",
    });
  });

  it("returns drive payloads unchanged", async () => {
    const status = {
      connected: true,
      email: "user@example.com",
      quotaUsed: 1,
      quotaTotal: 2,
      lastSyncAt: 3,
      syncing: false,
    };
    const selection = { paths: ["notes"] };
    const conflicts = [
      { path: "notes/a.md", conflictPath: "notes/a (conflict).md", reason: "x" },
    ];

    invokeMock
      .mockResolvedValueOnce({ clientId: "client-123" })
      .mockResolvedValueOnce(status)
      .mockResolvedValueOnce(selection)
      .mockResolvedValueOnce(conflicts);

    await expect(driveApi.getSettings()).resolves.toEqual({ clientId: "client-123" });
    await expect(driveApi.getStatus()).resolves.toBe(status);
    await expect(driveApi.getSelection()).resolves.toBe(selection);
    await expect(driveApi.getConflicts()).resolves.toBe(conflicts);
  });
});

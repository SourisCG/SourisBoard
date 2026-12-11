import { describe, expect, it } from "vitest";
import { errorCode, isTauri, pickFolder, vaultApi } from "@/shared/lib/tauri";

describe("tauri wrapper", () => {
  it("detects that tests are not running inside Tauri", () => {
    expect(isTauri).toBe(false);
  });

  it("returns null when picking a folder outside Tauri", async () => {
    await expect(pickFolder()).resolves.toBeNull();
  });

  it("rejects vault commands outside Tauri", async () => {
    await expect(vaultApi.getDefaultVaultPath()).rejects.toThrow("not_tauri");
    await expect(vaultApi.listVaults()).rejects.toThrow("not_tauri");
    await expect(vaultApi.createVault("/tmp/vault", "vault")).rejects.toThrow(
      "not_tauri",
    );
    await expect(vaultApi.openVault("/tmp/vault")).rejects.toThrow("not_tauri");
    await expect(vaultApi.removeVault("id")).rejects.toThrow("not_tauri");
    await expect(vaultApi.moveVault("id", "/tmp/vault")).rejects.toThrow("not_tauri");
    await expect(vaultApi.getActiveVault()).rejects.toThrow("not_tauri");
  });

  it("normalizes error codes from strings, errors and unknown values", () => {
    expect(errorCode("vaultNotFound")).toBe("vaultNotFound");
    expect(errorCode(new Error("permissionDenied"))).toBe("permissionDenied");
    expect(errorCode(42)).toBe("generic");
    expect(errorCode(null)).toBe("generic");
    expect(errorCode(undefined)).toBe("generic");
  });
});

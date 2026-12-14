import { invoke, isTauri } from "@/shared/lib/tauri";

interface SavedAssetDto {
  path: string;
}

interface ReadAssetDto {
  path: string;
  mimeType: string;
  dataBase64: string;
}

const resolvedUrlCache = new Map<string, Promise<string>>();

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function saveVaultAsset(file: File): Promise<string> {
  if (!isTauri) {
    return URL.createObjectURL(file);
  }
  const buffer = await file.arrayBuffer();
  const dataBase64 = bytesToBase64(new Uint8Array(buffer));
  const result = await invoke<SavedAssetDto>("save_asset", {
    fileName: file.name || "asset.png",
    mimeType: file.type || "application/octet-stream",
    dataBase64,
  });
  return result.path;
}

export function resolveVaultAssetUrl(src: string): Promise<string> {
  const trimmed = src.trim();
  const normalized = trimmed.replace(/^\.\//, "");
  if (
    !normalized ||
    /^(https?:|data:|blob:)/i.test(normalized) ||
    !normalized.startsWith("assets/") ||
    !isTauri
  ) {
    return Promise.resolve(trimmed);
  }

  const cached = resolvedUrlCache.get(normalized);
  if (cached) {
    return cached;
  }

  const pending = invoke<ReadAssetDto>("read_asset", { path: normalized })
    .then((data) => {
      const bytes = base64ToBytes(data.dataBase64);
      const blob = new Blob([bytes.buffer as ArrayBuffer], {
        type: data.mimeType || "application/octet-stream",
      });
      return URL.createObjectURL(blob);
    })
    .catch(() => {
      resolvedUrlCache.delete(normalized);
      return trimmed;
    });

  resolvedUrlCache.set(normalized, pending);
  return pending;
}

export type VideoEmbed =
  | { kind: "native"; src: string }
  | { kind: "youtube"; src: string }
  | { kind: "vimeo"; src: string };

export function parseVideoEmbedUrl(rawUrl: string): VideoEmbed | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  const normalizedRelative = trimmed.replace(/^\.\//, "");
  if (
    normalizedRelative.startsWith("assets/") ||
    trimmed.startsWith("blob:") ||
    /^data:video\//i.test(trimmed)
  ) {
    return { kind: "native", src: trimmed };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0];
    if (id && /^[A-Za-z0-9_-]{6,20}$/.test(id)) {
      return {
        kind: "youtube",
        src: `https://www.youtube-nocookie.com/embed/${id}`,
      };
    }
    return null;
  }

  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "www.youtube-nocookie.com"
  ) {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const id =
      parsed.searchParams.get("v") ||
      (segments[0] === "shorts" || segments[0] === "embed" ? segments[1] : null);
    if (id && /^[A-Za-z0-9_-]{6,20}$/.test(id)) {
      return {
        kind: "youtube",
        src: `https://www.youtube-nocookie.com/embed/${id}`,
      };
    }
    return null;
  }

  if (host === "vimeo.com" || host === "www.vimeo.com" || host === "player.vimeo.com") {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const id = segments[segments[0] === "video" ? 1 : 0];
    if (id && /^\d{4,16}$/.test(id)) {
      return {
        kind: "vimeo",
        src: `https://player.vimeo.com/video/${id}`,
      };
    }
    return null;
  }

  return { kind: "native", src: parsed.toString() };
}

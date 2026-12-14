import { errorCode, invoke, isTauri, type VaultSummary } from "@/shared/lib/tauri";

export interface DriveSettings {
  clientConfigured: boolean;
  customClient: boolean;
}

export interface DriveStatus {
  connected: boolean;
  email?: string | null;
  quotaUsed?: number | string | null;
  quotaTotal?: number | string | null;
  lastSyncAt?: string | number | null;
  syncing: boolean;
  error?: string | null;
}

export interface DriveSelection {
  paths: string[];
}

export interface DriveVaultSync {
  vaultId: string;
  vaultName: string;
  vaultPath: string;
  enabled: boolean;
  remoteFolderPath: string;
}

export type DriveConflictResolution = "keepLocal" | "keepRemote" | "keepBoth";

export interface DriveConflict {
  path: string;
  conflictPath: string;
  reason: string;
}

export interface DriveProgress {
  phase: string;
  path: string;
  done: number;
  total: number;
}

export interface DriveDoneSummary {
  uploaded: number;
  downloaded: number;
  conflicts: number;
  errors: number;
}

export type DriveSyncDirection =
  | "download"
  | "upload"
  | "delete_local"
  | "delete_remote"
  | "conflict";

export interface DriveSyncPreviewItem {
  path: string;
  direction: DriveSyncDirection;
  modifiedMs?: number | null;
  size?: number | null;
}

export interface DriveSyncPreview {
  incoming: number;
  outgoing: number;
  conflicts: number;
  items: DriveSyncPreviewItem[];
}

export interface DriveRemoteVault {
  id: string;
  name: string;
  remoteFolderPath: string;
  modifiedAt?: string | null;
  linkedVaultId?: string | null;
}

export interface DriveErrorPayload {
  code: string;
  message: string;
}

export const DRIVE_ERROR_CODES = [
  "not_connected",
  "missing_client_id",
  "oauth_cancelled",
  "oauth_state_mismatch",
  "token_expired",
  "rate_limited",
  "forbidden",
  "drive_error",
  "missing_client_secret",
  "sync_in_progress",
  "content_conflict",
  "io_error",
  "sync_incomplete",
  "mass_deletion_blocked",
  "download_too_large",
  "content_too_large",
  "vault_sync_not_enabled",
] as const;

export type DriveErrorCode = (typeof DRIVE_ERROR_CODES)[number];

const DRIVE_ERROR_KEYS: Record<string, string> = {
  not_connected: "driveNotConnected",
  missing_client_id: "driveMissingClientId",
  oauth_cancelled: "oauthCancelled",
  oauth_state_mismatch: "oauthStateMismatch",
  token_expired: "tokenExpired",
  rate_limited: "rateLimited",
  forbidden: "forbidden",
  drive_error: "driveError",
  missing_client_secret: "missingClientSecret",
  sync_in_progress: "syncInProgress",
  content_conflict: "contentConflict",
  io_error: "ioError",
  sync_incomplete: "syncIncomplete",
  mass_deletion_blocked: "massDeletionBlocked",
  download_too_large: "downloadTooLarge",
  content_too_large: "contentTooLarge",
  vault_sync_not_enabled: "driveVaultSyncNotEnabled",
  not_tauri: "notTauri",
};

export const DRIVE_CONFLICT_REASONS = [
  "both_created_different",
  "both_modified",
  "remote_deleted_local_modified",
  "local_changed_before_overwrite",
] as const;

export type DriveConflictReason = (typeof DRIVE_CONFLICT_REASONS)[number];

const DRIVE_CONFLICT_REASON_KEYS: Record<string, string> = {
  both_created_different: "bothCreatedDifferent",
  bothCreatedDifferent: "bothCreatedDifferent",
  both_modified: "bothModified",
  bothModified: "bothModified",
  remote_deleted_local_modified: "remoteDeletedLocalModified",
  remoteDeletedLocalModified: "remoteDeletedLocalModified",
  local_changed_before_overwrite: "localChangedBeforeOverwrite",
  localChangedBeforeOverwrite: "localChangedBeforeOverwrite",
};

export function driveConflictReasonKey(reason: unknown): string {
  if (typeof reason === "string") {
    const key = DRIVE_CONFLICT_REASON_KEYS[reason.trim()];
    if (key) {
      return key;
    }
  }
  return "reasonUnknown";
}

const KNOWN_ERROR_CODES = new Set<string>([...DRIVE_ERROR_CODES, "not_tauri"]);

export function driveErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.trim().length > 0) {
      return code.trim();
    }
  }
  const raw = errorCode(error).trim();
  const separator = raw.indexOf(":");
  if (separator > 0) {
    const prefix = raw.slice(0, separator).trim();
    if (KNOWN_ERROR_CODES.has(prefix)) {
      return prefix;
    }
  }
  return raw;
}

export function driveErrorKey(error: unknown): string {
  return DRIVE_ERROR_KEYS[driveErrorCode(error)] ?? "generic";
}

export const driveApi = {
  getSettings(): Promise<DriveSettings> {
    return invoke<DriveSettings>("drive_get_settings");
  },
  setCustomClient(clientId: string, clientSecret: string): Promise<void> {
    return invoke<void>("drive_set_custom_client", { clientId, clientSecret });
  },
  clearCustomClient(): Promise<void> {
    return invoke<void>("drive_clear_custom_client");
  },
  connect(): Promise<DriveStatus> {
    return invoke<DriveStatus>("drive_connect");
  },
  disconnect(): Promise<void> {
    return invoke<void>("drive_disconnect");
  },
  getStatus(): Promise<DriveStatus> {
    return invoke<DriveStatus>("drive_status");
  },
  status(): Promise<DriveStatus> {
    return invoke<DriveStatus>("drive_status");
  },
  getSelection(): Promise<DriveSelection> {
    return invoke<DriveSelection>("drive_get_selection");
  },
  setSelection(paths: string[]): Promise<void> {
    return invoke<void>("drive_set_selection", { paths });
  },
  getVaultSync(): Promise<DriveVaultSync> {
    return invoke<DriveVaultSync>("drive_get_vault_sync");
  },
  setVaultSync(enabled: boolean): Promise<DriveVaultSync> {
    return invoke<DriveVaultSync>("drive_set_vault_sync", { enabled });
  },
  syncNow(): Promise<DriveStatus> {
    return invoke<DriveStatus>("drive_sync_now");
  },
  previewSync(): Promise<DriveSyncPreview> {
    return invoke<DriveSyncPreview>("drive_preview_sync");
  },
  pullNow(): Promise<DriveStatus> {
    return invoke<DriveStatus>("drive_pull_now");
  },
  pushNow(): Promise<DriveStatus> {
    return invoke<DriveStatus>("drive_push_now");
  },
  downloadFile(path: string): Promise<DriveStatus> {
    return invoke<DriveStatus>("drive_download_file", { path });
  },
  listRemoteVaults(): Promise<DriveRemoteVault[]> {
    return invoke<DriveRemoteVault[]>("drive_list_remote_vaults");
  },
  defaultImportPath(vaultName: string): Promise<string> {
    return invoke<string>("drive_default_import_path", { vaultName });
  },
  importVault(
    folderId: string,
    vaultName: string,
    localPath: string,
  ): Promise<VaultSummary> {
    return invoke<VaultSummary>("drive_import_vault", {
      folderId,
      vaultName,
      localPath,
    });
  },
  getConflicts(): Promise<DriveConflict[]> {
    return invoke<DriveConflict[]>("drive_get_conflicts");
  },
  resolveConflict(path: string, resolution: DriveConflictResolution): Promise<void> {
    return invoke<void>("drive_resolve_conflict", { path, resolution });
  },
};

export type DriveUnsubscribe = () => void;

export async function subscribeToDriveEvent<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<DriveUnsubscribe> {
  if (!isTauri) {
    return () => undefined;
  }
  try {
    const { listen } = await import("@tauri-apps/api/event");
    return await listen<T>(event, (received) => {
      handler(received.payload);
    });
  } catch {
    return () => undefined;
  }
}

export function onDriveProgress(
  handler: (payload: DriveProgress) => void,
): Promise<DriveUnsubscribe> {
  return subscribeToDriveEvent("drive://progress", handler);
}

export function onDriveConflict(
  handler: (payload: DriveConflict) => void,
): Promise<DriveUnsubscribe> {
  return subscribeToDriveEvent("drive://conflict", handler);
}

export function onDriveDone(
  handler: (payload: DriveDoneSummary) => void,
): Promise<DriveUnsubscribe> {
  return subscribeToDriveEvent("drive://done", handler);
}

export function onDriveError(
  handler: (payload: DriveErrorPayload) => void,
): Promise<DriveUnsubscribe> {
  return subscribeToDriveEvent("drive://error", handler);
}

export interface DriveEventHandlers {
  onProgress?: (payload: DriveProgress) => void;
  onConflict?: (payload: DriveConflict) => void;
  onDone?: (payload: DriveDoneSummary) => void;
  onError?: (payload: DriveErrorPayload) => void;
}

export async function subscribeToDriveEvents(
  handlers: DriveEventHandlers,
): Promise<DriveUnsubscribe> {
  if (!isTauri) {
    return () => undefined;
  }
  const unsubscribeProgress = handlers.onProgress
    ? await onDriveProgress(handlers.onProgress)
    : () => undefined;
  const unsubscribeConflict = handlers.onConflict
    ? await onDriveConflict(handlers.onConflict)
    : () => undefined;
  const unsubscribeDone = handlers.onDone
    ? await onDriveDone(handlers.onDone)
    : () => undefined;
  const unsubscribeError = handlers.onError
    ? await onDriveError(handlers.onError)
    : () => undefined;

  return () => {
    unsubscribeProgress();
    unsubscribeConflict();
    unsubscribeDone();
    unsubscribeError();
  };
}

export const DRIVE_SELECTION_ROOTS = [
  "notes",
  "drawings",
  "canvases",
  "assets",
] as const;

export type DriveSelectionRoot = (typeof DRIVE_SELECTION_ROOTS)[number];

export type DriveSelectionState = "checked" | "indeterminate" | "unchecked";

function normalizePath(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

export function normalizeDriveSelection(paths: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const value of paths) {
    const path = normalizePath(value);
    if (path.length > 0) {
      unique.add(path);
    }
  }
  return [...unique];
}

export function driveSelectionState(
  paths: readonly string[],
  root: string,
): DriveSelectionState {
  const normalizedRoot = normalizePath(root);
  const normalizedPaths = paths.map(normalizePath);
  if (normalizedPaths.includes(normalizedRoot)) {
    return "checked";
  }
  if (normalizedPaths.some((path) => path.startsWith(`${normalizedRoot}/`))) {
    return "indeterminate";
  }
  return "unchecked";
}

export function driveSelectionEquals(
  left: readonly string[],
  right: readonly string[],
): boolean {
  const normalizedLeft = normalizeDriveSelection(left).sort();
  const normalizedRight = normalizeDriveSelection(right).sort();
  return (
    normalizedLeft.length === normalizedRight.length &&
    normalizedLeft.every((path, index) => path === normalizedRight[index])
  );
}

const BYTE_UNITS = [
  "byte",
  "kilobyte",
  "megabyte",
  "gigabyte",
  "terabyte",
  "petabyte",
] as const;

export function parseDriveBytes(
  value: number | string | null | undefined,
): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function formatDriveBytes(
  value: number | string | null | undefined,
  locale = "en",
): string | null {
  const bytes = parseDriveBytes(value);
  if (bytes === null) {
    return null;
  }
  let unitIndex = 0;
  let scaled = Math.max(0, bytes);
  while (scaled >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    scaled /= 1024;
    unitIndex += 1;
  }
  const unit = BYTE_UNITS[unitIndex] ?? "byte";
  const maximumFractionDigits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits,
  }).format(scaled);
}

export function formatDriveDate(
  value: string | number | null | undefined,
  locale = "en",
): string | null {
  let date: Date | null = null;
  if (typeof value === "number" && Number.isFinite(value)) {
    const milliseconds = value < 1_000_000_000_000 ? value * 1000 : value;
    date = new Date(milliseconds);
  } else if (typeof value === "string" && value.trim().length > 0) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      const milliseconds = numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
      date = new Date(milliseconds);
    } else {
      date = new Date(value);
    }
  }
  if (!date || Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

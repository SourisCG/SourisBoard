use serde::Serialize;
use tauri::{AppHandle, Emitter};

use super::settings::StoredConflict;
use super::sync::{SyncEvents, SyncReport};

const EVENT_PROGRESS: &str = "drive://progress";
const EVENT_CONFLICT: &str = "drive://conflict";
const EVENT_DONE: &str = "drive://done";
const EVENT_ERROR: &str = "drive://error";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveSettingsDto {
    pub client_configured: bool,
    pub custom_client: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveVaultSyncDto {
    pub vault_id: String,
    pub vault_name: String,
    pub vault_path: String,
    pub enabled: bool,
    pub remote_folder_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveSelectionDto {
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConflictDto {
    pub path: String,
    pub conflict_path: String,
    pub reason: String,
}

impl From<StoredConflict> for ConflictDto {
    fn from(conflict: StoredConflict) -> Self {
        Self {
            path: conflict.path,
            conflict_path: conflict.conflict_path,
            reason: conflict.reason,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveStatusDto {
    pub connected: bool,
    pub email: Option<String>,
    pub quota_used: Option<u64>,
    pub quota_total: Option<u64>,
    pub last_sync_at: Option<String>,
    pub syncing: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveSyncPreviewItemDto {
    pub path: String,
    pub direction: String,
    pub modified_ms: Option<i64>,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveSyncPreviewDto {
    pub incoming: usize,
    pub outgoing: usize,
    pub conflicts: usize,
    pub items: Vec<DriveSyncPreviewItemDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveRemoteVaultDto {
    pub id: String,
    pub name: String,
    pub remote_folder_path: String,
    pub modified_at: Option<String>,
    pub linked_vault_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    phase: String,
    path: Option<String>,
    done: usize,
    total: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConflictEvent {
    path: String,
    conflict_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DoneEvent {
    uploaded: u64,
    downloaded: u64,
    conflicts: u64,
    errors: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ErrorEvent {
    code: String,
    message: String,
}

pub(crate) struct AppEvents {
    app: AppHandle,
}

impl AppEvents {
    pub(crate) fn new(app: AppHandle) -> Self {
        Self { app }
    }

    pub(crate) fn done(&self, report: &SyncReport) {
        let _ = self.app.emit(
            EVENT_DONE,
            DoneEvent {
                uploaded: report.uploaded,
                downloaded: report.downloaded,
                conflicts: report.conflicts,
                errors: report.errors,
            },
        );
    }
}

impl SyncEvents for AppEvents {
    fn progress(&self, phase: &str, path: Option<&str>, done: usize, total: usize) {
        let _ = self.app.emit(
            EVENT_PROGRESS,
            ProgressEvent {
                phase: phase.to_owned(),
                path: path.map(str::to_owned),
                done,
                total,
            },
        );
    }

    fn conflict(&self, path: &str, conflict_path: &str) {
        let _ = self.app.emit(
            EVENT_CONFLICT,
            ConflictEvent {
                path: path.to_owned(),
                conflict_path: conflict_path.to_owned(),
            },
        );
    }

    fn error(&self, code: &str, message: &str) {
        let _ = self.app.emit(
            EVENT_ERROR,
            ErrorEvent {
                code: code.to_owned(),
                message: message.to_owned(),
            },
        );
    }
}

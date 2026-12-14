mod execute;
mod local;
mod plan;
mod remote;

#[cfg(test)]
mod tests;

pub(crate) const APP_FOLDER_NAME: &str = "SourisBoard";
pub(crate) const MAX_TRANSFER_BYTES: u64 = 64 * 1024 * 1024;
pub(crate) const MAX_SYNC_TRANSFER_BYTES: u64 = 256 * 1024 * 1024;
pub(crate) const MAX_REMOTE_DELETIONS: usize = 10;

#[cfg(test)]
pub(crate) use execute::run_sync;
pub(crate) use execute::{
    download_single_file, resolve_conflict, run_sync_with_mode, ConflictResolution, ResolveInput,
};
#[cfg(test)]
pub(crate) use local::md5_hex;
pub(crate) use plan::{preview_sync, preview_sync_with_listing, SyncInput, SyncMode, SyncReport};
pub(crate) use remote::{
    ensure_app_root, ensure_vault_root, find_app_root, find_vault_root, list_remote_vault_folders,
    DriveRemote, RemoteListing, SyncEvents,
};
#[cfg(test)]
pub(crate) use remote::{NoopEvents, RemoteEntry};

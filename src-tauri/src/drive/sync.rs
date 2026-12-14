use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fs;
use std::path::Path;

use souris_core::fsutil::resolve_within;
use souris_drive::{
    conflict_copy_name_unique, decide, normalize_relative_path, BaseState, ConflictKind, Decision,
    DriveClient, DriveFile, LocalState, RemoteState, SyncSelection, Tombstone,
};
use time::OffsetDateTime;
use walkdir::WalkDir;

use super::error::{
    DriveFailure, CONTENT_CONFLICT, DOWNLOAD_TOO_LARGE, DRIVE_ERROR, IO_ERROR,
    MASS_DELETION_BLOCKED, SYNC_INCOMPLETE,
};
use super::fs_safe;
use super::settings::{validate_conflict_pair, StoredConflict};

pub(crate) const APP_FOLDER_NAME: &str = "SourisBoard";
pub(crate) const MAX_TRANSFER_BYTES: u64 = 64 * 1024 * 1024;
pub(crate) const MAX_SYNC_TRANSFER_BYTES: u64 = 256 * 1024 * 1024;
pub(crate) const MAX_REMOTE_DELETIONS: usize = 10;

pub(crate) trait SyncEvents: Send + Sync {
    fn progress(&self, phase: &str, path: Option<&str>, done: usize, total: usize);
    fn conflict(&self, path: &str, conflict_path: &str);
    fn error(&self, code: &str, message: &str);
}

#[cfg(test)]
pub(crate) struct NoopEvents;

#[cfg(test)]
impl SyncEvents for NoopEvents {
    fn progress(&self, _phase: &str, _path: Option<&str>, _done: usize, _total: usize) {}
    fn conflict(&self, _path: &str, _conflict_path: &str) {}
    fn error(&self, _code: &str, _message: &str) {}
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RemoteEntry {
    pub id: String,
    pub rel_path: String,
    pub md5: Option<String>,
    pub modified_ms: Option<i64>,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct RemoteListing {
    pub root_id: String,
    pub files: BTreeMap<String, RemoteEntry>,
    pub folders: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RemoteFileInfo {
    pub id: String,
    pub md5: Option<String>,
    pub modified_ms: Option<i64>,
    pub size: Option<u64>,
}

pub(crate) trait RemoteBackend: Send + Sync {
    async fn list_tree(&self, root_id: &str) -> Result<RemoteListing, DriveFailure>;
    async fn create_folder(&self, parent_id: &str, name: &str) -> Result<String, DriveFailure>;
    async fn download(&self, file_id: &str, max_bytes: u64) -> Result<Vec<u8>, DriveFailure>;
    async fn stat(&self, file_id: &str) -> Result<RemoteFileInfo, DriveFailure>;
    async fn upload_new(
        &self,
        parent_id: &str,
        name: &str,
        mime_type: &str,
        content: &[u8],
    ) -> Result<RemoteFileInfo, DriveFailure>;
    async fn replace(
        &self,
        file_id: &str,
        mime_type: &str,
        content: &[u8],
    ) -> Result<RemoteFileInfo, DriveFailure>;
    async fn trash(&self, file_id: &str) -> Result<(), DriveFailure>;
}

pub(crate) struct DriveRemote {
    client: DriveClient,
}

impl DriveRemote {
    pub(crate) fn new(client: DriveClient) -> Self {
        Self { client }
    }
}

impl RemoteBackend for DriveRemote {
    async fn list_tree(&self, root_id: &str) -> Result<RemoteListing, DriveFailure> {
        let mut listing = RemoteListing {
            root_id: root_id.to_owned(),
            files: BTreeMap::new(),
            folders: BTreeMap::new(),
        };
        listing.folders.insert(String::new(), root_id.to_owned());
        let mut queue = VecDeque::from([(root_id.to_owned(), String::new())]);
        while let Some((folder_id, prefix)) = queue.pop_front() {
            for file in list_all_files(&self.client, &folder_id).await? {
                if file.is_trashed() {
                    continue;
                }
                let Some(name) = file.name.clone() else {
                    continue;
                };
                let relative = if prefix.is_empty() {
                    name
                } else {
                    format!("{prefix}/{name}")
                };
                let Some(relative) = normalize_relative_path(&relative) else {
                    continue;
                };
                if relative.is_empty() {
                    continue;
                }
                if file.is_folder() {
                    listing.folders.insert(relative.clone(), file.id.clone());
                    queue.push_back((file.id, relative));
                } else {
                    let entry = remote_entry_from_file(&file, &relative);
                    listing.files.entry(relative).or_insert(entry);
                }
            }
        }
        Ok(listing)
    }

    async fn create_folder(&self, parent_id: &str, name: &str) -> Result<String, DriveFailure> {
        let folder = self
            .client
            .create_folder(name, Some(parent_id))
            .await
            .map_err(DriveFailure::from_drive)?;
        Ok(folder.id)
    }

    async fn download(&self, file_id: &str, max_bytes: u64) -> Result<Vec<u8>, DriveFailure> {
        self.client
            .download_file_with_limit(file_id, max_bytes)
            .await
            .map_err(DriveFailure::from_drive)
    }

    async fn stat(&self, file_id: &str) -> Result<RemoteFileInfo, DriveFailure> {
        let details = self
            .client
            .get_file_info(file_id)
            .await
            .map_err(DriveFailure::from_drive)?;
        let modified_ms = details.modified_at().and_then(offset_ms);
        let size = details.size_bytes();
        Ok(RemoteFileInfo {
            id: details.id,
            md5: normalized_hash(details.md5_checksum.as_deref()),
            modified_ms,
            size,
        })
    }

    async fn upload_new(
        &self,
        parent_id: &str,
        name: &str,
        mime_type: &str,
        content: &[u8],
    ) -> Result<RemoteFileInfo, DriveFailure> {
        let upload = souris_drive::UploadFile::new(name, mime_type, content).with_parent(parent_id);
        let file = self
            .client
            .upload_file(upload)
            .await
            .map_err(DriveFailure::from_drive)?;
        Ok(remote_file_info(file))
    }

    async fn replace(
        &self,
        file_id: &str,
        mime_type: &str,
        content: &[u8],
    ) -> Result<RemoteFileInfo, DriveFailure> {
        let file = self
            .client
            .update_file_content(file_id, mime_type, content)
            .await
            .map_err(DriveFailure::from_drive)?;
        Ok(remote_file_info(file))
    }

    async fn trash(&self, file_id: &str) -> Result<(), DriveFailure> {
        self.client
            .trash_file(file_id)
            .await
            .map(|_| ())
            .map_err(DriveFailure::from_drive)
    }
}

pub(crate) async fn find_app_root(
    client: &DriveClient,
    current: Option<&str>,
) -> Result<Option<String>, DriveFailure> {
    let root_children = list_all_files(client, "root").await?;
    if let Some(current) = current {
        if root_children.iter().any(|file| file.id == current) {
            match client.get_file_info(current).await {
                Ok(details) if is_valid_app_root(&details) => return Ok(Some(current.to_owned())),
                Ok(_) | Err(souris_drive::DriveError::NotFound { .. }) => {}
                Err(error) => return Err(DriveFailure::from_drive(error)),
            }
        }
    }
    for file in root_children {
        if !file.is_folder() || file.is_trashed() || file.name.as_deref() != Some(APP_FOLDER_NAME) {
            continue;
        }
        match client.get_file_info(&file.id).await {
            Ok(details) if is_valid_app_root(&details) => return Ok(Some(file.id)),
            Ok(_) | Err(souris_drive::DriveError::NotFound { .. }) => {}
            Err(error) => return Err(DriveFailure::from_drive(error)),
        }
    }
    Ok(None)
}

pub(crate) async fn ensure_app_root(
    client: &DriveClient,
    current: Option<&str>,
) -> Result<String, DriveFailure> {
    if let Some(found) = find_app_root(client, current).await? {
        return Ok(found);
    }
    let folder = client
        .create_folder(APP_FOLDER_NAME, Some("root"))
        .await
        .map_err(DriveFailure::from_drive)?;
    Ok(folder.id)
}

fn is_valid_app_root(details: &souris_drive::DriveFileDetails) -> bool {
    details.is_folder()
        && !details.is_trashed()
        && details.name.as_deref() == Some(APP_FOLDER_NAME)
        && details.owned_by_me == Some(true)
}

pub(crate) async fn find_vault_root(
    client: &DriveClient,
    app_root_id: &str,
    folder_name: &str,
    current: Option<&str>,
) -> Result<Option<String>, DriveFailure> {
    let children = list_all_files(client, app_root_id).await?;
    if let Some(current) = current {
        if children.iter().any(|file| file.id == current) {
            match client.get_file_info(current).await {
                Ok(details) if is_valid_vault_root(&details, folder_name) => {
                    return Ok(Some(current.to_owned()));
                }
                Ok(_) | Err(souris_drive::DriveError::NotFound { .. }) => {}
                Err(error) => return Err(DriveFailure::from_drive(error)),
            }
        }
    }
    for file in children {
        if !file.is_folder() || file.is_trashed() || file.name.as_deref() != Some(folder_name) {
            continue;
        }
        match client.get_file_info(&file.id).await {
            Ok(details) if is_valid_vault_root(&details, folder_name) => return Ok(Some(file.id)),
            Ok(_) | Err(souris_drive::DriveError::NotFound { .. }) => {}
            Err(error) => return Err(DriveFailure::from_drive(error)),
        }
    }
    Ok(None)
}

pub(crate) async fn ensure_vault_root(
    client: &DriveClient,
    app_root_id: &str,
    folder_name: &str,
    current: Option<&str>,
) -> Result<String, DriveFailure> {
    if let Some(found) = find_vault_root(client, app_root_id, folder_name, current).await? {
        return Ok(found);
    }
    let folder = client
        .create_folder(folder_name, Some(app_root_id))
        .await
        .map_err(DriveFailure::from_drive)?;
    Ok(folder.id)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RemoteVaultFolder {
    pub id: String,
    pub name: String,
    pub modified_at: Option<String>,
}

pub(crate) async fn list_remote_vault_folders(
    client: &DriveClient,
    app_root_id: &str,
) -> Result<Vec<RemoteVaultFolder>, DriveFailure> {
    let children = list_all_files(client, app_root_id).await?;
    let mut folders = Vec::new();
    for file in children {
        if !file.is_folder() || file.is_trashed() {
            continue;
        }
        let Some(name) = file
            .name
            .clone()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
        else {
            continue;
        };
        folders.push(RemoteVaultFolder {
            id: file.id,
            name,
            modified_at: file.modified_time,
        });
    }
    folders.sort_by_key(|left| left.name.to_lowercase());
    Ok(folders)
}

fn is_valid_vault_root(details: &souris_drive::DriveFileDetails, expected_name: &str) -> bool {
    details.is_folder()
        && !details.is_trashed()
        && details.name.as_deref() == Some(expected_name)
        && details.owned_by_me == Some(true)
}

async fn list_all_files(
    client: &DriveClient,
    folder_id: &str,
) -> Result<Vec<DriveFile>, DriveFailure> {
    let mut files = Vec::new();
    let mut page_token: Option<String> = None;
    let mut pages = 0_u32;
    loop {
        let page = client
            .list_folder_page(folder_id, page_token.as_deref(), Some(1000))
            .await
            .map_err(DriveFailure::from_drive)?;
        files.extend(page.files);
        pages += 1;
        match page.next_page_token {
            Some(token) if !token.is_empty() && pages < 10_000 => page_token = Some(token),
            _ => break,
        }
    }
    Ok(files)
}

fn remote_entry_from_file(file: &DriveFile, relative: &str) -> RemoteEntry {
    RemoteEntry {
        id: file.id.clone(),
        rel_path: relative.to_owned(),
        md5: normalized_hash(file.md5_checksum.as_deref()),
        modified_ms: file.modified_at().and_then(offset_ms),
        size: file.size_bytes(),
    }
}

fn remote_file_info(file: DriveFile) -> RemoteFileInfo {
    let modified_ms = file.modified_at().and_then(offset_ms);
    let size = file.size_bytes();
    RemoteFileInfo {
        id: file.id,
        md5: normalized_hash(file.md5_checksum.as_deref()),
        modified_ms,
        size,
    }
}

fn normalized_hash(value: Option<&str>) -> Option<String> {
    value
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty())
}

fn offset_ms(value: OffsetDateTime) -> Option<i64> {
    i64::try_from(value.unix_timestamp_nanos() / 1_000_000)
        .ok()
        .filter(|value| *value >= 0)
}

#[derive(Debug, Clone)]
pub(crate) struct LocalFile {
    pub md5: String,
    pub modified_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct BasePut {
    pub path: String,
    pub base: BaseState,
    pub remote_id: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct SyncReport {
    pub uploaded: u64,
    pub downloaded: u64,
    pub conflicts: u64,
    pub errors: u64,
    pub base_puts: Vec<BasePut>,
    pub base_removes: Vec<String>,
    pub tombstones: Vec<Tombstone>,
    pub new_conflicts: Vec<StoredConflict>,
    pub last_error_code: Option<&'static str>,
}

pub(crate) struct SyncInput<'a> {
    pub vault_root: &'a Path,
    pub selection: &'a SyncSelection,
    pub root_id: &'a str,
    pub bases: &'a BTreeMap<String, BaseState>,
    pub existing_conflicts: &'a [StoredConflict],
    pub now_ms: i64,
    pub confirm_mass_deletion: bool,
    pub max_transfer_bytes: u64,
    pub max_sync_transfer_bytes: u64,
}

struct PlanItem {
    path: String,
    decision: Decision,
    local: Option<LocalFile>,
    remote: Option<RemoteEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum SyncMode {
    #[default]
    Both,
    PullOnly,
    PushOnly,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SyncPreviewItem {
    pub path: String,
    pub direction: &'static str,
    pub modified_ms: Option<i64>,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct SyncPreview {
    pub incoming: usize,
    pub outgoing: usize,
    pub conflicts: usize,
    pub items: Vec<SyncPreviewItem>,
}

struct PlannedSync {
    listing: RemoteListing,
    skip_paths: BTreeSet<String>,
    tracked_files: BTreeSet<String>,
    plan: Vec<PlanItem>,
    report: SyncReport,
}

struct NoopSyncEvents;

impl SyncEvents for NoopSyncEvents {
    fn progress(&self, _phase: &str, _path: Option<&str>, _done: usize, _total: usize) {}
    fn conflict(&self, _path: &str, _conflict_path: &str) {}
    fn error(&self, _code: &str, _message: &str) {}
}

fn build_sync_plan_from_listing(
    listing: RemoteListing,
    events: &dyn SyncEvents,
    input: &SyncInput<'_>,
) -> Result<PlannedSync, DriveFailure> {
    let mut report = SyncReport::default();
    let skip_paths: BTreeSet<String> = input
        .existing_conflicts
        .iter()
        .filter(|conflict| validate_conflict_pair(&conflict.path, &conflict.conflict_path))
        .map(|conflict| conflict.conflict_path.clone())
        .collect();
    let scan = scan_local(
        input.vault_root,
        input.selection,
        &skip_paths,
        events,
        &mut report,
    );
    if !scan.complete {
        return Err(DriveFailure::new(
            SYNC_INCOMPLETE,
            "the local vault scan was incomplete; aborting before planning deletions",
        ));
    }
    let locals = scan.files;

    let mut paths: BTreeSet<String> = locals.keys().cloned().collect();
    paths.extend(listing.files.keys().cloned());
    paths.extend(input.bases.keys().cloned());
    let tracked_files: BTreeSet<String> = listing
        .files
        .keys()
        .cloned()
        .chain(
            input
                .bases
                .keys()
                .filter(|path| input.selection.is_selected(path))
                .cloned(),
        )
        .collect();

    let mut plan = Vec::new();
    for path in paths {
        if !input.selection.is_selected(&path) {
            continue;
        }
        let local = locals.get(&path);
        let remote = listing.files.get(&path);
        let local_state = local.map_or_else(LocalState::missing, |local| {
            LocalState::present(local.md5.clone(), local.modified_ms)
        });
        let remote_state = remote.map_or_else(RemoteState::missing, |remote| match &remote.md5 {
            Some(hash) => RemoteState::present(hash.clone(), remote.modified_ms.unwrap_or(0)),
            None => RemoteState::present_unknown(remote.modified_ms.unwrap_or(0)),
        });
        let decision = decide(local_state, remote_state, input.bases.get(&path).cloned());
        if decision != Decision::Noop {
            plan.push(PlanItem {
                path,
                decision,
                local: local.cloned(),
                remote: remote.cloned(),
            });
        }
    }

    Ok(PlannedSync {
        listing,
        skip_paths,
        tracked_files,
        plan,
        report,
    })
}

pub(crate) fn preview_sync_with_listing(
    listing: RemoteListing,
    input: &SyncInput<'_>,
) -> Result<SyncPreview, DriveFailure> {
    let planned = build_sync_plan_from_listing(listing, &NoopSyncEvents, input)?;
    let mut preview = SyncPreview::default();
    for item in planned.plan {
        let (direction, modified_ms, size) = match item.decision {
            Decision::Download | Decision::RestoreLocal => {
                preview.incoming += 1;
                (
                    "download",
                    item.remote.as_ref().and_then(|r| r.modified_ms),
                    item.remote.as_ref().and_then(|r| r.size),
                )
            }
            Decision::DeleteLocal => {
                preview.incoming += 1;
                (
                    "delete_local",
                    item.local.as_ref().map(|l| l.modified_ms),
                    None,
                )
            }
            Decision::Upload => {
                preview.outgoing += 1;
                ("upload", item.local.as_ref().map(|l| l.modified_ms), None)
            }
            Decision::DeleteRemote => {
                preview.outgoing += 1;
                (
                    "delete_remote",
                    item.remote.as_ref().and_then(|r| r.modified_ms),
                    item.remote.as_ref().and_then(|r| r.size),
                )
            }
            Decision::ConflictKeepBoth(_) => {
                preview.conflicts += 1;
                (
                    "conflict",
                    item.remote
                        .as_ref()
                        .and_then(|r| r.modified_ms)
                        .or_else(|| item.local.as_ref().map(|l| l.modified_ms)),
                    item.remote.as_ref().and_then(|r| r.size),
                )
            }
            Decision::Noop | Decision::Identical | Decision::DropBase => continue,
        };
        preview.items.push(SyncPreviewItem {
            path: item.path,
            direction,
            modified_ms,
            size,
        });
    }
    Ok(preview)
}

pub(crate) async fn preview_sync<R: RemoteBackend>(
    backend: &R,
    input: SyncInput<'_>,
) -> Result<SyncPreview, DriveFailure> {
    let listing = backend.list_tree(input.root_id).await?;
    preview_sync_with_listing(listing, &input)
}

fn include_decision(mode: SyncMode, decision: Decision) -> bool {
    match mode {
        SyncMode::Both => true,
        SyncMode::PullOnly => matches!(
            decision,
            Decision::Download
                | Decision::RestoreLocal
                | Decision::DeleteLocal
                | Decision::Identical
                | Decision::DropBase
                | Decision::ConflictKeepBoth(_)
        ),
        SyncMode::PushOnly => matches!(
            decision,
            Decision::Upload | Decision::DeleteRemote | Decision::Identical | Decision::DropBase
        ),
    }
}

#[cfg(test)]
pub(crate) async fn run_sync<R: RemoteBackend>(
    backend: &R,
    events: &dyn SyncEvents,
    input: SyncInput<'_>,
) -> Result<SyncReport, DriveFailure> {
    run_sync_with_mode(backend, events, input, SyncMode::Both).await
}

pub(crate) async fn run_sync_with_mode<R: RemoteBackend>(
    backend: &R,
    events: &dyn SyncEvents,
    input: SyncInput<'_>,
    mode: SyncMode,
) -> Result<SyncReport, DriveFailure> {
    let listing = backend.list_tree(input.root_id).await?;
    let planned = build_sync_plan_from_listing(listing, events, &input)?;
    let mut listing = planned.listing;
    let mut skip_paths = planned.skip_paths;
    let mut report = planned.report;
    let tracked_files = planned.tracked_files;
    let plan: Vec<PlanItem> = planned
        .plan
        .into_iter()
        .filter(|item| include_decision(mode, item.decision))
        .collect();

    let remote_deletions = plan
        .iter()
        .filter(|item| item.decision == Decision::DeleteRemote)
        .count();
    let mass_deletion = remote_deletions > MAX_REMOTE_DELETIONS
        || (!tracked_files.is_empty()
            && remote_deletions.saturating_mul(100) > tracked_files.len().saturating_mul(25));
    if mass_deletion && !input.confirm_mass_deletion {
        return Err(DriveFailure::new(
            MASS_DELETION_BLOCKED,
            format!(
                "sync would delete {remote_deletions} remote file(s) out of {} tracked; confirmation is required",
                tracked_files.len()
            ),
        ));
    }

    let total = plan.len();
    for (index, item) in plan.iter().enumerate() {
        let mut context = ApplyContext {
            backend,
            events,
            vault_root: input.vault_root,
            listing: &mut listing,
            report: &mut report,
            skip_paths: &mut skip_paths,
            now_ms: input.now_ms,
            transfer_bytes: 0,
            max_transfer_bytes: input.max_transfer_bytes,
            max_sync_transfer_bytes: input.max_sync_transfer_bytes,
        };
        if let Err(error) = context.apply(item).await {
            report.errors += 1;
            report.last_error_code = Some(error.code);
            events.error(error.code, &error.message);
        }
        events.progress(phase_for(item.decision), Some(&item.path), index + 1, total);
    }
    Ok(report)
}

pub(crate) async fn download_single_file<R: RemoteBackend>(
    backend: &R,
    events: &dyn SyncEvents,
    input: SyncInput<'_>,
    rel_path: &str,
) -> Result<SyncReport, DriveFailure> {
    let Some(normalized) = normalize_relative_path(rel_path).filter(|value| !value.is_empty())
    else {
        return Err(DriveFailure::new(DRIVE_ERROR, "invalid relative file path"));
    };
    if !input.selection.is_selected(&normalized) {
        return Err(DriveFailure::new(
            DRIVE_ERROR,
            "the requested file is outside the selected sync folders",
        ));
    }
    let mut listing = backend.list_tree(input.root_id).await?;
    let remote = listing.files.get(&normalized).cloned().ok_or_else(|| {
        DriveFailure::new(
            DRIVE_ERROR,
            format!("{normalized} was not found on Google Drive"),
        )
    })?;
    let mut skip_paths: BTreeSet<String> = input
        .existing_conflicts
        .iter()
        .filter(|conflict| validate_conflict_pair(&conflict.path, &conflict.conflict_path))
        .map(|conflict| conflict.conflict_path.clone())
        .collect();
    let local = match fs_safe::resolve_for_read(input.vault_root, &normalized) {
        Ok(path) if path.is_file() => {
            let bytes = read_local_bytes(&path)?;
            let modified_ms = fs::metadata(&path)
                .ok()
                .and_then(|meta| metadata_ms(&meta))
                .unwrap_or(0);
            Some(LocalFile {
                md5: md5_hex(&bytes),
                modified_ms,
            })
        }
        Ok(_) => None,
        Err(_) => None,
    };
    let item = PlanItem {
        path: normalized.clone(),
        decision: Decision::Download,
        local,
        remote: Some(remote),
    };
    let mut report = SyncReport::default();
    let mut context = ApplyContext {
        backend,
        events,
        vault_root: input.vault_root,
        listing: &mut listing,
        report: &mut report,
        skip_paths: &mut skip_paths,
        now_ms: input.now_ms,
        transfer_bytes: 0,
        max_transfer_bytes: input.max_transfer_bytes,
        max_sync_transfer_bytes: input.max_sync_transfer_bytes,
    };
    context.apply_download(&item).await?;
    events.progress("download", Some(&normalized), 1, 1);
    Ok(report)
}

fn phase_for(decision: Decision) -> &'static str {
    match decision {
        Decision::Upload => "upload",
        Decision::Download | Decision::RestoreLocal => "download",
        Decision::DeleteLocal | Decision::DeleteRemote | Decision::DropBase => "delete",
        Decision::ConflictKeepBoth(_) => "conflict",
        Decision::Identical | Decision::Noop => "check",
    }
}

struct ApplyContext<'a, R: RemoteBackend> {
    backend: &'a R,
    events: &'a dyn SyncEvents,
    vault_root: &'a Path,
    listing: &'a mut RemoteListing,
    report: &'a mut SyncReport,
    skip_paths: &'a mut BTreeSet<String>,
    now_ms: i64,
    transfer_bytes: u64,
    max_transfer_bytes: u64,
    max_sync_transfer_bytes: u64,
}

impl<R: RemoteBackend> ApplyContext<'_, R> {
    async fn apply(&mut self, item: &PlanItem) -> Result<(), DriveFailure> {
        match item.decision {
            Decision::Noop => Ok(()),
            Decision::Identical => self.apply_identical(item),
            Decision::Upload => self.apply_upload(item).await,
            Decision::Download | Decision::RestoreLocal => self.apply_download(item).await,
            Decision::DeleteLocal => self.apply_delete_local(item),
            Decision::DeleteRemote => self.apply_delete_remote(item).await,
            Decision::DropBase => {
                self.report.base_removes.push(item.path.clone());
                Ok(())
            }
            Decision::ConflictKeepBoth(kind) => self.apply_conflict(item, kind).await,
        }
    }

    fn apply_identical(&mut self, item: &PlanItem) -> Result<(), DriveFailure> {
        let local = item
            .local
            .as_ref()
            .ok_or_else(|| DriveFailure::io("local file disappeared during sync"))?;
        let remote = item
            .remote
            .as_ref()
            .ok_or_else(|| DriveFailure::new(DRIVE_ERROR, "remote file disappeared during sync"))?;
        self.report.base_puts.push(BasePut {
            path: item.path.clone(),
            base: make_base(&local.md5, Some(local.modified_ms), remote.modified_ms),
            remote_id: Some(remote.id.clone()),
        });
        Ok(())
    }

    async fn apply_upload(&mut self, item: &PlanItem) -> Result<(), DriveFailure> {
        if item.local.is_none() {
            return Err(DriveFailure::io("local file disappeared during sync"));
        }
        let current = read_local_file(self.vault_root, &item.path)?;
        let parent = parent_relative(&item.path);
        let parent_id = ensure_remote_dir(self.backend, self.listing, &parent).await?;
        let name = file_name(&item.path);
        let mime_type = mime_for_path(name);
        let remote = match &item.remote {
            Some(existing) => {
                self.backend
                    .replace(&existing.id, mime_type, &current.bytes)
                    .await?
            }
            None => {
                self.backend
                    .upload_new(&parent_id, name, mime_type, &current.bytes)
                    .await?
            }
        };
        let local_ms = Some(current.modified_ms).filter(|value| *value > 0);
        self.report.base_puts.push(BasePut {
            path: item.path.clone(),
            base: make_base(&current.md5, local_ms, remote.modified_ms),
            remote_id: Some(remote.id.clone()),
        });
        self.listing.files.insert(
            item.path.clone(),
            RemoteEntry {
                id: remote.id,
                rel_path: item.path.clone(),
                md5: Some(current.md5),
                modified_ms: remote.modified_ms,
                size: Some(current.bytes.len() as u64),
            },
        );
        self.report.uploaded += 1;
        Ok(())
    }

    async fn apply_download(&mut self, item: &PlanItem) -> Result<(), DriveFailure> {
        let remote = item
            .remote
            .as_ref()
            .ok_or_else(|| DriveFailure::new(DRIVE_ERROR, "remote file disappeared during sync"))?;
        let content = self.download_limited(remote, &item.path).await?;
        if let Some(current) = self.read_current_local(&item.path)? {
            let unchanged = item.local.as_ref().is_some_and(|planned| {
                planned.md5 == current.md5 && planned.modified_ms == current.modified_ms
            });
            if !unchanged {
                let conflict_path =
                    unique_conflict_path(self.vault_root, self.listing, &item.path, self.now_ms);
                fs_safe::write_atomic(self.vault_root, &conflict_path, &current.bytes)?;
                self.record_conflict(
                    item.path.clone(),
                    conflict_path,
                    "local_changed_before_overwrite",
                );
                return Ok(());
            }
        }
        let destination = fs_safe::write_atomic(self.vault_root, &item.path, &content)?;
        let hash = md5_hex(&content);
        let local_ms = file_mtime_ms(&destination).unwrap_or(self.now_ms);
        self.report.base_puts.push(BasePut {
            path: item.path.clone(),
            base: make_base(&hash, Some(local_ms), remote.modified_ms),
            remote_id: Some(remote.id.clone()),
        });
        self.report.downloaded += 1;
        Ok(())
    }

    fn apply_delete_local(&mut self, item: &PlanItem) -> Result<(), DriveFailure> {
        if item.local.is_none() {
            return Err(DriveFailure::io("local file disappeared during sync"));
        }
        move_local_to_trash(self.vault_root, &item.path, self.now_ms)?;
        self.report.tombstones.push(Tombstone::new(
            item.path.clone(),
            item.remote.as_ref().map(|remote| remote.id.clone()),
            self.now_ms,
        ));
        self.report.base_removes.push(item.path.clone());
        Ok(())
    }

    async fn apply_delete_remote(&mut self, item: &PlanItem) -> Result<(), DriveFailure> {
        let remote = item
            .remote
            .as_ref()
            .ok_or_else(|| DriveFailure::new(DRIVE_ERROR, "remote file disappeared during sync"))?;
        let current = self.backend.stat(&remote.id).await?;
        if current.md5 != remote.md5 || current.modified_ms != remote.modified_ms {
            return Err(DriveFailure::new(
                CONTENT_CONFLICT,
                format!(
                    "{} changed on Drive after it was listed; refusing to trash it",
                    item.path
                ),
            ));
        }
        self.backend.trash(&remote.id).await?;
        self.report.tombstones.push(Tombstone::new(
            item.path.clone(),
            Some(remote.id.clone()),
            self.now_ms,
        ));
        self.report.base_removes.push(item.path.clone());
        self.listing.files.remove(&item.path);
        Ok(())
    }

    async fn apply_conflict(
        &mut self,
        item: &PlanItem,
        kind: ConflictKind,
    ) -> Result<(), DriveFailure> {
        let conflict_path =
            unique_conflict_path(self.vault_root, self.listing, &item.path, self.now_ms);
        match kind {
            ConflictKind::RemoteDeletedLocalModified => {
                let current = read_local_file(self.vault_root, &item.path)?;
                fs_safe::write_atomic(self.vault_root, &conflict_path, &current.bytes)?;
                let parent = parent_relative(&item.path);
                let parent_id = ensure_remote_dir(self.backend, self.listing, &parent).await?;
                let remote = self
                    .backend
                    .upload_new(
                        &parent_id,
                        file_name(&item.path),
                        mime_for_path(&item.path),
                        &current.bytes,
                    )
                    .await?;
                let local_ms = Some(current.modified_ms).filter(|value| *value > 0);
                self.report.base_puts.push(BasePut {
                    path: item.path.clone(),
                    base: make_base(&current.md5, local_ms, remote.modified_ms),
                    remote_id: Some(remote.id.clone()),
                });
                self.listing.files.insert(
                    item.path.clone(),
                    RemoteEntry {
                        id: remote.id,
                        rel_path: item.path.clone(),
                        md5: Some(current.md5),
                        modified_ms: remote.modified_ms,
                        size: Some(current.bytes.len() as u64),
                    },
                );
            }
            ConflictKind::BothCreatedDifferent | ConflictKind::BothModified => {
                let remote = item.remote.as_ref().ok_or_else(|| {
                    DriveFailure::new(DRIVE_ERROR, "remote file disappeared during sync")
                })?;
                let content = self.download_limited(remote, &item.path).await?;
                fs_safe::write_atomic(self.vault_root, &conflict_path, &content)?;
            }
        }
        self.record_conflict(item.path.clone(), conflict_path, conflict_reason(kind));
        Ok(())
    }

    fn read_current_local(&self, relative: &str) -> Result<Option<LocalBytes>, DriveFailure> {
        let resolved = fs_safe::resolve_for_read(self.vault_root, relative)?;
        match fs::metadata(&resolved) {
            Ok(metadata) if metadata.is_file() => {
                let bytes = read_local_bytes(&resolved)?;
                Ok(Some(LocalBytes {
                    md5: md5_hex(&bytes),
                    modified_ms: metadata_ms(&metadata).unwrap_or(0),
                    bytes,
                }))
            }
            Ok(_) => Err(DriveFailure::io(format!(
                "{relative} is no longer a regular file"
            ))),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(DriveFailure::io(format!(
                "failed to inspect {relative}: {error}"
            ))),
        }
    }

    fn transfer_limit(&self, path: &str) -> Result<u64, DriveFailure> {
        let remaining = self
            .max_sync_transfer_bytes
            .saturating_sub(self.transfer_bytes);
        if remaining == 0 {
            return Err(DriveFailure::new(
                DOWNLOAD_TOO_LARGE,
                format!("{path} exceeds the aggregate per-sync transfer limit"),
            ));
        }
        Ok(self.max_transfer_bytes.min(remaining))
    }

    async fn download_limited(
        &mut self,
        remote: &RemoteEntry,
        path: &str,
    ) -> Result<Vec<u8>, DriveFailure> {
        let limit = self.transfer_limit(path)?;
        if remote.size.is_some_and(|size| size > limit) {
            return Err(DriveFailure::new(
                DOWNLOAD_TOO_LARGE,
                format!("{path} exceeds the in-memory transfer limit"),
            ));
        }
        let content = self.backend.download(&remote.id, limit).await?;
        if content.len() as u64 > limit {
            return Err(DriveFailure::new(
                DOWNLOAD_TOO_LARGE,
                format!("{path} exceeded the streamed transfer limit"),
            ));
        }
        self.transfer_bytes = self.transfer_bytes.saturating_add(content.len() as u64);
        Ok(content)
    }

    fn record_conflict(&mut self, path: String, conflict_path: String, reason: &str) {
        let event_path = path.clone();
        let conflict = StoredConflict {
            path,
            conflict_path: conflict_path.clone(),
            reason: reason.to_owned(),
        };
        self.skip_paths.insert(conflict_path.clone());
        self.report.new_conflicts.push(conflict);
        self.report.conflicts += 1;
        self.events.conflict(&event_path, &conflict_path);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ConflictResolution {
    Local,
    Remote,
    Both,
}

impl ConflictResolution {
    pub(crate) fn parse(value: Option<&str>) -> Result<Self, DriveFailure> {
        match value.unwrap_or("keepBoth") {
            "keepLocal" => Ok(Self::Local),
            "keepRemote" => Ok(Self::Remote),
            "keepBoth" => Ok(Self::Both),
            other => Err(DriveFailure::new(
                DRIVE_ERROR,
                format!("unknown conflict resolution: {other}"),
            )),
        }
    }
}

pub(crate) struct ResolveInput<'a> {
    pub vault_root: &'a Path,
    pub root_id: &'a str,
    pub conflict: &'a StoredConflict,
    pub resolution: ConflictResolution,
    pub now_ms: i64,
}

pub(crate) async fn resolve_conflict<R: RemoteBackend>(
    backend: &R,
    input: ResolveInput<'_>,
) -> Result<SyncReport, DriveFailure> {
    let path = input.conflict.path.as_str();
    let conflict_path = input.conflict.conflict_path.as_str();
    if !validate_conflict_pair(path, conflict_path) {
        return Err(DriveFailure::new(
            CONTENT_CONFLICT,
            "invalid or tampered conflict path",
        ));
    }
    let mut listing = backend.list_tree(input.root_id).await?;
    let mut report = SyncReport::default();
    let remote_original = listing.files.get(path).cloned();

    match input.resolution {
        ConflictResolution::Local => {
            let local = read_local_file(input.vault_root, path)?;
            let parent_id =
                ensure_remote_dir(backend, &mut listing, &parent_relative(path)).await?;
            let remote = match &remote_original {
                Some(existing) => {
                    backend
                        .replace(&existing.id, mime_for_path(path), &local.bytes)
                        .await?
                }
                None => {
                    backend
                        .upload_new(
                            &parent_id,
                            file_name(path),
                            mime_for_path(path),
                            &local.bytes,
                        )
                        .await?
                }
            };
            report.base_puts.push(BasePut {
                path: path.to_owned(),
                base: make_base(&local.md5, Some(local.modified_ms), remote.modified_ms),
                remote_id: Some(remote.id),
            });
            report.uploaded += 1;
            remove_local_copy(input.vault_root, path, conflict_path)?;
        }
        ConflictResolution::Remote => {
            let remote = remote_original.ok_or_else(|| {
                DriveFailure::new(
                    CONTENT_CONFLICT,
                    "cannot keep the remote version because it is not available",
                )
            })?;
            let content = backend.download(&remote.id, MAX_TRANSFER_BYTES).await?;
            if content.len() as u64 > MAX_TRANSFER_BYTES {
                return Err(DriveFailure::new(
                    DOWNLOAD_TOO_LARGE,
                    "remote file exceeds the 64 MiB in-memory transfer limit",
                ));
            }
            let destination = fs_safe::write_atomic(input.vault_root, path, &content)?;
            let hash = md5_hex(&content);
            let local_ms = file_mtime_ms(&destination).unwrap_or(input.now_ms);
            report.base_puts.push(BasePut {
                path: path.to_owned(),
                base: make_base(&hash, Some(local_ms), remote.modified_ms),
                remote_id: Some(remote.id),
            });
            report.downloaded += 1;
            remove_local_copy(input.vault_root, path, conflict_path)?;
        }
        ConflictResolution::Both => {
            let local = read_local_file(input.vault_root, path)?;
            let parent_id =
                ensure_remote_dir(backend, &mut listing, &parent_relative(path)).await?;
            let remote = match &remote_original {
                Some(existing) => {
                    backend
                        .replace(&existing.id, mime_for_path(path), &local.bytes)
                        .await?
                }
                None => {
                    backend
                        .upload_new(
                            &parent_id,
                            file_name(path),
                            mime_for_path(path),
                            &local.bytes,
                        )
                        .await?
                }
            };
            report.base_puts.push(BasePut {
                path: path.to_owned(),
                base: make_base(&local.md5, Some(local.modified_ms), remote.modified_ms),
                remote_id: Some(remote.id),
            });
            report.uploaded += 1;

            let copy = read_local_file(input.vault_root, conflict_path)?;
            let copy_parent =
                ensure_remote_dir(backend, &mut listing, &parent_relative(conflict_path)).await?;
            let existing_copy = listing.files.get(conflict_path).cloned();
            let remote_copy = match &existing_copy {
                Some(existing) => {
                    backend
                        .replace(&existing.id, mime_for_path(conflict_path), &copy.bytes)
                        .await?
                }
                None => {
                    backend
                        .upload_new(
                            &copy_parent,
                            file_name(conflict_path),
                            mime_for_path(conflict_path),
                            &copy.bytes,
                        )
                        .await?
                }
            };
            report.base_puts.push(BasePut {
                path: conflict_path.to_owned(),
                base: make_base(&copy.md5, Some(copy.modified_ms), remote_copy.modified_ms),
                remote_id: Some(remote_copy.id),
            });
            report.uploaded += 1;
        }
    }
    Ok(report)
}

fn conflict_reason(kind: ConflictKind) -> &'static str {
    match kind {
        ConflictKind::BothCreatedDifferent => "both_created_different",
        ConflictKind::BothModified => "both_modified",
        ConflictKind::RemoteDeletedLocalModified => "remote_deleted_local_modified",
    }
}

struct LocalScan {
    files: BTreeMap<String, LocalFile>,
    complete: bool,
}

fn report_scan_error(report: &mut SyncReport, events: &dyn SyncEvents, message: String) {
    report.errors += 1;
    report.last_error_code = Some(IO_ERROR);
    events.error(IO_ERROR, &message);
}

fn scan_local(
    vault_root: &Path,
    selection: &SyncSelection,
    skip_paths: &BTreeSet<String>,
    events: &dyn SyncEvents,
    report: &mut SyncReport,
) -> LocalScan {
    let mut files = BTreeMap::new();
    let mut complete = true;
    let canonical = match fs::canonicalize(vault_root) {
        Ok(canonical) if canonical.is_dir() => canonical,
        Ok(_) => {
            report_scan_error(
                report,
                events,
                "the vault root is not a directory".to_owned(),
            );
            return LocalScan {
                files,
                complete: false,
            };
        }
        Err(error) => {
            report_scan_error(
                report,
                events,
                format!("failed to resolve the vault root: {error}"),
            );
            return LocalScan {
                files,
                complete: false,
            };
        }
    };
    for root in &selection.roots {
        let Some(normalized_root) = normalize_relative_path(root) else {
            complete = false;
            report_scan_error(report, events, format!("unsafe selected root: {root}"));
            continue;
        };
        let start = if normalized_root.is_empty() {
            canonical.clone()
        } else {
            let candidate = canonical.join(&normalized_root);
            match fs::symlink_metadata(&candidate) {
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    complete = false;
                    report_scan_error(
                        report,
                        events,
                        format!("selected root is a symlink: {normalized_root}"),
                    );
                    continue;
                }
                Ok(metadata) if metadata.is_file() || metadata.is_dir() => {}
                Ok(_) => {
                    complete = false;
                    report_scan_error(
                        report,
                        events,
                        format!(
                            "selected root is not a regular file or directory: {normalized_root}"
                        ),
                    );
                    continue;
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    complete = false;
                    report_scan_error(
                        report,
                        events,
                        format!("selected root is missing: {normalized_root}"),
                    );
                    continue;
                }
                Err(error) => {
                    complete = false;
                    report_scan_error(
                        report,
                        events,
                        format!("failed to inspect selected root {normalized_root}: {error}"),
                    );
                    continue;
                }
            }
            match resolve_within(&canonical, &normalized_root) {
                Ok(path) if path.starts_with(&canonical) => path,
                Ok(_) => {
                    complete = false;
                    report_scan_error(
                        report,
                        events,
                        format!("selected root escapes the vault: {normalized_root}"),
                    );
                    continue;
                }
                Err(error) => {
                    complete = false;
                    report_scan_error(
                        report,
                        events,
                        format!("failed to resolve selected root {normalized_root}: {error}"),
                    );
                    continue;
                }
            }
        };
        for entry in WalkDir::new(&start).follow_links(false) {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    complete = false;
                    report_scan_error(report, events, format!("failed to walk the vault: {error}"));
                    continue;
                }
            };
            let file_type = entry.file_type();
            if file_type.is_symlink() {
                complete = false;
                report_scan_error(
                    report,
                    events,
                    format!("refusing to scan symlink {}", entry.path().display()),
                );
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            let path = entry.path();
            let Ok(relative) = path.strip_prefix(&canonical) else {
                complete = false;
                report_scan_error(
                    report,
                    events,
                    format!("walked a path outside the vault: {}", path.display()),
                );
                continue;
            };
            let Some(relative) = normalize_relative_path(&relative.to_string_lossy()) else {
                complete = false;
                report_scan_error(
                    report,
                    events,
                    format!("unsafe local path: {}", relative.display()),
                );
                continue;
            };
            if relative.is_empty() {
                complete = false;
                report_scan_error(report, events, "encountered an empty local path".to_owned());
                continue;
            }
            if !selection.is_selected(&relative) || skip_paths.contains(&relative) {
                continue;
            }
            let metadata = match entry.metadata() {
                Ok(metadata) => metadata,
                Err(error) => {
                    complete = false;
                    report_scan_error(
                        report,
                        events,
                        format!("failed to inspect {relative}: {error}"),
                    );
                    continue;
                }
            };
            if !metadata.is_file() {
                complete = false;
                report_scan_error(
                    report,
                    events,
                    format!("{relative} is no longer a regular file"),
                );
                continue;
            }
            if metadata.len() > MAX_TRANSFER_BYTES {
                complete = false;
                report_scan_error(
                    report,
                    events,
                    format!("{relative} exceeds the 64 MiB in-memory transfer limit"),
                );
                continue;
            }
            let resolved = match fs_safe::resolve_for_read(&canonical, &relative) {
                Ok(path) => path,
                Err(error) => {
                    complete = false;
                    report_scan_error(
                        report,
                        events,
                        format!("refusing to read {relative}: {error}"),
                    );
                    continue;
                }
            };
            let content = match fs::read(&resolved) {
                Ok(content) => content,
                Err(error) => {
                    complete = false;
                    report_scan_error(
                        report,
                        events,
                        format!("failed to read {relative}: {error}"),
                    );
                    continue;
                }
            };
            files.insert(
                relative,
                LocalFile {
                    md5: md5_hex(&content),
                    modified_ms: metadata_ms(&metadata).unwrap_or(0),
                },
            );
        }
    }
    LocalScan { files, complete }
}

fn make_base(
    hash: &str,
    local_modified_ms: Option<i64>,
    remote_modified_ms: Option<i64>,
) -> BaseState {
    BaseState {
        content_hash: Some(hash.to_owned()),
        local_modified_ms,
        remote_modified_ms,
    }
}

fn read_local_bytes(path: &Path) -> Result<Vec<u8>, DriveFailure> {
    let metadata = fs::metadata(path)
        .map_err(|error| DriveFailure::io(format!("failed to inspect local file: {error}")))?;
    if metadata.len() > MAX_TRANSFER_BYTES {
        return Err(DriveFailure::new(
            IO_ERROR,
            "local file exceeds the 64 MiB in-memory transfer limit",
        ));
    }
    let content = fs::read(path)
        .map_err(|error| DriveFailure::io(format!("failed to read local file: {error}")))?;
    if content.len() as u64 > MAX_TRANSFER_BYTES {
        return Err(DriveFailure::new(
            IO_ERROR,
            "local file exceeds the 64 MiB in-memory transfer limit",
        ));
    }
    Ok(content)
}

struct LocalBytes {
    bytes: Vec<u8>,
    md5: String,
    modified_ms: i64,
}

fn read_local_file(vault_root: &Path, relative: &str) -> Result<LocalBytes, DriveFailure> {
    let path = fs_safe::resolve_for_read(vault_root, relative)?;
    let bytes = read_local_bytes(&path)?;
    Ok(LocalBytes {
        md5: md5_hex(&bytes),
        modified_ms: file_mtime_ms(&path).unwrap_or(0),
        bytes,
    })
}

fn trash_parent_relative(relative: &str) -> String {
    let parent = parent_relative(relative);
    if parent.is_empty() {
        ".trash".to_owned()
    } else {
        format!(".trash/{parent}")
    }
}

fn move_local_to_trash(vault_root: &Path, relative: &str, now_ms: i64) -> Result<(), DriveFailure> {
    fs_safe::reject_trash_symlink(vault_root)?;
    let parent = parent_relative(relative);
    let trash_parent = trash_parent_relative(relative);
    let existing = fs_safe::list_dir(vault_root, &trash_parent).unwrap_or_default();
    let original = file_name(relative);
    let name = if existing
        .iter()
        .any(|entry| entry.eq_ignore_ascii_case(original))
    {
        conflict_copy_name_unique(original, conflict_time(now_ms), existing)
    } else {
        original.to_owned()
    };
    let destination = if parent.is_empty() {
        format!(".trash/{name}")
    } else {
        format!(".trash/{parent}/{name}")
    };
    fs_safe::move_file(vault_root, relative, &destination)
}

fn remove_local_copy(
    vault_root: &Path,
    path: &str,
    conflict_path: &str,
) -> Result<(), DriveFailure> {
    if path == conflict_path {
        return Ok(());
    }
    if !validate_conflict_pair(path, conflict_path) {
        return Err(DriveFailure::new(
            CONTENT_CONFLICT,
            "refusing to remove an invalid conflict copy path",
        ));
    }
    fs_safe::remove_file(vault_root, conflict_path)
}

async fn ensure_remote_dir<R: RemoteBackend>(
    backend: &R,
    listing: &mut RemoteListing,
    relative_dir: &str,
) -> Result<String, DriveFailure> {
    let Some(relative_dir) = normalize_relative_path(relative_dir) else {
        return Err(DriveFailure::new(
            DRIVE_ERROR,
            "invalid remote directory path",
        ));
    };
    if relative_dir.is_empty() {
        return Ok(listing.root_id.clone());
    }
    let mut parent_id = listing.root_id.clone();
    let mut current = String::new();
    for component in relative_dir.split('/') {
        if component.is_empty() {
            continue;
        }
        if current.is_empty() {
            current.push_str(component);
        } else {
            current.push('/');
            current.push_str(component);
        }
        if let Some(id) = listing.folders.get(&current) {
            parent_id = id.clone();
            continue;
        }
        let id = backend.create_folder(&parent_id, component).await?;
        listing.folders.insert(current.clone(), id.clone());
        parent_id = id;
    }
    Ok(parent_id)
}

fn unique_conflict_path(
    vault_root: &Path,
    listing: &RemoteListing,
    relative: &str,
    now_ms: i64,
) -> String {
    let parent = parent_relative(relative);
    let mut existing: Vec<String> = child_names(listing, &parent).into_iter().collect();
    let local_names = if parent.is_empty() {
        fs_safe::canonical_root(vault_root)
            .ok()
            .and_then(|root| fs::read_dir(root).ok())
            .map(|entries| {
                entries
                    .filter_map(Result::ok)
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default()
    } else {
        fs_safe::list_dir(vault_root, &parent).unwrap_or_default()
    };
    existing.extend(local_names);
    let name = conflict_copy_name_unique(file_name(relative), conflict_time(now_ms), existing);
    if parent.is_empty() {
        name
    } else {
        format!("{parent}/{name}")
    }
}

fn child_names(listing: &RemoteListing, parent: &str) -> BTreeSet<String> {
    let prefix = if parent.is_empty() {
        String::new()
    } else {
        format!("{parent}/")
    };
    let mut names = BTreeSet::new();
    for path in listing.folders.keys().chain(listing.files.keys()) {
        if let Some(rest) = path.strip_prefix(&prefix) {
            if let Some(name) = rest.split('/').next() {
                if !name.is_empty() {
                    names.insert(name.to_owned());
                }
            }
        }
    }
    names
}

fn conflict_time(now_ms: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(now_ms) * 1_000_000)
        .unwrap_or_else(|_| OffsetDateTime::now_utc())
}

fn parent_relative(path: &str) -> String {
    path.rsplit_once('/')
        .map(|(parent, _)| parent.to_owned())
        .unwrap_or_default()
}

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

pub(crate) fn md5_hex(content: &[u8]) -> String {
    format!("{:x}", md5::compute(content))
}

fn metadata_ms(metadata: &fs::Metadata) -> Option<i64> {
    let modified = metadata.modified().ok()?;
    let elapsed = modified.duration_since(std::time::UNIX_EPOCH).ok()?;
    i64::try_from(elapsed.as_millis()).ok()
}

fn file_mtime_ms(path: &Path) -> Option<i64> {
    metadata_ms(&fs::metadata(path).ok()?)
}

pub(crate) fn mime_for_path(path: &str) -> &'static str {
    match path
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .as_deref()
    {
        Some("md" | "markdown") => "text/markdown",
        Some("json" | "canvas" | "excalidraw") => "application/json",
        Some("txt") => "text/plain",
        Some("csv") => "text/csv",
        Some("html" | "htm") => "text/html",
        Some("css") => "text/css",
        Some("js") => "text/javascript",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("pdf") => "application/pdf",
        Some("zip") => "application/zip",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("yaml" | "yml") => "application/yaml",
        Some("toml") => "application/toml",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    use std::sync::Mutex;

    use souris_drive::{BaseState, SyncSelection};
    use tempfile::tempdir;

    use super::*;
    use crate::drive::settings::DEFAULT_EXCLUDES;

    #[derive(Default)]
    struct FakeDrive {
        folders: BTreeMap<String, (String, Option<String>)>,
        files: BTreeMap<String, FakeFile>,
        next_id: u64,
    }

    struct FakeFile {
        id: String,
        name: String,
        parent_id: Option<String>,
        content: Vec<u8>,
        modified_ms: i64,
    }

    #[derive(Default)]
    struct MemoryBackend {
        drive: Mutex<FakeDrive>,
        mutate_before_download: Mutex<Option<(PathBuf, Vec<u8>)>>,
        mutate_before_stat: Mutex<Option<Vec<u8>>>,
    }

    impl MemoryBackend {
        fn next_id(drive: &mut FakeDrive) -> String {
            drive.next_id += 1;
            format!("id-{}", drive.next_id)
        }

        fn seed(&self, relative: &str, content: &[u8]) {
            let mut drive = self.drive.lock().unwrap();
            let mut parent: Option<String> = None;
            let components: Vec<&str> = relative.split('/').collect();
            for (index, component) in components.iter().enumerate() {
                if index + 1 == components.len() {
                    let id = Self::next_id(&mut drive);
                    drive.files.insert(
                        id.clone(),
                        FakeFile {
                            id,
                            name: (*component).to_owned(),
                            parent_id: parent.clone(),
                            content: content.to_vec(),
                            modified_ms: 1,
                        },
                    );
                } else {
                    let existing = drive
                        .folders
                        .iter()
                        .find_map(|(id, (name, folder_parent))| {
                            (name == component && *folder_parent == parent).then(|| id.clone())
                        });
                    let id = match existing {
                        Some(id) => id,
                        None => {
                            let id = Self::next_id(&mut drive);
                            drive
                                .folders
                                .insert(id.clone(), ((*component).to_owned(), parent.clone()));
                            id
                        }
                    };
                    parent = Some(id);
                }
            }
        }

        fn snapshot(&self) -> BTreeMap<String, Vec<u8>> {
            let drive = self.drive.lock().unwrap();
            let paths = folder_paths(&drive);
            drive
                .files
                .values()
                .map(|file| {
                    let parent = file
                        .parent_id
                        .as_ref()
                        .and_then(|id| paths.get(id).cloned())
                        .unwrap_or_default();
                    let path = if parent.is_empty() {
                        file.name.clone()
                    } else {
                        format!("{parent}/{}", file.name)
                    };
                    (path, file.content.clone())
                })
                .collect()
        }

        fn raw_file(&self, relative: &str) -> Option<Vec<u8>> {
            self.snapshot().get(relative).cloned()
        }
    }

    fn folder_paths(drive: &FakeDrive) -> BTreeMap<String, String> {
        let mut paths = BTreeMap::new();
        loop {
            let mut progressed = false;
            for (id, (name, parent)) in &drive.folders {
                if paths.contains_key(id) {
                    continue;
                }
                match parent.as_deref() {
                    None | Some("root") => {
                        paths.insert(id.clone(), name.clone());
                        progressed = true;
                    }
                    Some(parent) => {
                        if let Some(parent_path) = paths.get(parent).cloned() {
                            paths.insert(id.clone(), format!("{parent_path}/{name}"));
                            progressed = true;
                        }
                    }
                }
            }
            if !progressed {
                break;
            }
        }
        paths
    }

    impl RemoteBackend for MemoryBackend {
        async fn list_tree(&self, root_id: &str) -> Result<RemoteListing, DriveFailure> {
            let drive = self.drive.lock().unwrap();
            let paths = folder_paths(&drive);
            let mut folders = BTreeMap::new();
            for (id, path) in &paths {
                folders.insert(path.clone(), id.clone());
            }
            let mut files = BTreeMap::new();
            for file in drive.files.values() {
                let parent = file
                    .parent_id
                    .as_ref()
                    .and_then(|id| paths.get(id).cloned())
                    .unwrap_or_default();
                let relative = if parent.is_empty() {
                    file.name.clone()
                } else {
                    format!("{parent}/{}", file.name)
                };
                files.insert(
                    relative.clone(),
                    RemoteEntry {
                        id: file.id.clone(),
                        rel_path: relative,
                        md5: Some(md5_hex(&file.content)),
                        modified_ms: Some(file.modified_ms),
                        size: Some(file.content.len() as u64),
                    },
                );
            }
            Ok(RemoteListing {
                root_id: root_id.to_owned(),
                files,
                folders,
            })
        }

        async fn create_folder(&self, parent_id: &str, name: &str) -> Result<String, DriveFailure> {
            let mut drive = self.drive.lock().unwrap();
            let id = Self::next_id(&mut drive);
            drive
                .folders
                .insert(id.clone(), (name.to_owned(), Some(parent_id.to_owned())));
            Ok(id)
        }

        async fn download(&self, file_id: &str, max_bytes: u64) -> Result<Vec<u8>, DriveFailure> {
            if let Some((path, content)) = self.mutate_before_download.lock().unwrap().take() {
                fs::write(path, content).unwrap();
            }
            let drive = self.drive.lock().unwrap();
            let content = drive
                .files
                .get(file_id)
                .map(|file| file.content.clone())
                .ok_or_else(|| DriveFailure::new(DRIVE_ERROR, "missing fake file"))?;
            if content.len() as u64 > max_bytes {
                return Err(DriveFailure::new(
                    DOWNLOAD_TOO_LARGE,
                    "fake download exceeded the limit",
                ));
            }
            Ok(content)
        }

        async fn stat(&self, file_id: &str) -> Result<RemoteFileInfo, DriveFailure> {
            let mutation = self.mutate_before_stat.lock().unwrap().take();
            let mut drive = self.drive.lock().unwrap();
            let file = drive
                .files
                .get_mut(file_id)
                .ok_or_else(|| DriveFailure::new(DRIVE_ERROR, "missing fake file"))?;
            if let Some(content) = mutation {
                file.content = content;
                file.modified_ms += 10;
            }
            Ok(RemoteFileInfo {
                id: file.id.clone(),
                md5: Some(md5_hex(&file.content)),
                modified_ms: Some(file.modified_ms),
                size: Some(file.content.len() as u64),
            })
        }

        async fn upload_new(
            &self,
            parent_id: &str,
            name: &str,
            _mime_type: &str,
            content: &[u8],
        ) -> Result<RemoteFileInfo, DriveFailure> {
            let mut drive = self.drive.lock().unwrap();
            let id = Self::next_id(&mut drive);
            drive.files.insert(
                id.clone(),
                FakeFile {
                    id: id.clone(),
                    name: name.to_owned(),
                    parent_id: Some(parent_id.to_owned()),
                    content: content.to_vec(),
                    modified_ms: 2,
                },
            );
            Ok(RemoteFileInfo {
                id,
                md5: Some(md5_hex(content)),
                modified_ms: Some(2),
                size: Some(content.len() as u64),
            })
        }

        async fn replace(
            &self,
            file_id: &str,
            _mime_type: &str,
            content: &[u8],
        ) -> Result<RemoteFileInfo, DriveFailure> {
            let mut drive = self.drive.lock().unwrap();
            let file = drive
                .files
                .get_mut(file_id)
                .ok_or_else(|| DriveFailure::new(DRIVE_ERROR, "missing fake file"))?;
            file.content = content.to_vec();
            file.modified_ms += 1;
            Ok(RemoteFileInfo {
                id: file_id.to_owned(),
                md5: Some(md5_hex(content)),
                modified_ms: Some(file.modified_ms),
                size: Some(content.len() as u64),
            })
        }

        async fn trash(&self, file_id: &str) -> Result<(), DriveFailure> {
            let mut drive = self.drive.lock().unwrap();
            drive.files.remove(file_id);
            Ok(())
        }
    }

    fn selection() -> SyncSelection {
        SyncSelection::new(["notes", "drawings", "canvases", "assets"])
            .with_exclude(DEFAULT_EXCLUDES)
    }

    fn ensure_vault_roots(root: &Path) {
        for directory in ["notes", "drawings", "canvases", "assets"] {
            fs::create_dir_all(root.join(directory)).unwrap();
        }
    }

    fn write_file(root: &Path, relative: &str, content: &[u8]) {
        ensure_vault_roots(root);
        let path = root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn sync_input<'a>(
        root: &'a Path,
        selection: &'a SyncSelection,
        bases: &'a BTreeMap<String, BaseState>,
        now_ms: i64,
    ) -> SyncInput<'a> {
        SyncInput {
            vault_root: root,
            selection,
            root_id: "root",
            bases,
            existing_conflicts: &[],
            now_ms,
            confirm_mass_deletion: false,
            max_transfer_bytes: MAX_TRANSFER_BYTES,
            max_sync_transfer_bytes: MAX_SYNC_TRANSFER_BYTES,
        }
    }

    #[tokio::test]
    async fn local_only_files_are_uploaded_and_based() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        write_file(root, "notes/a.md", b"# Alpha\n");

        let backend = MemoryBackend::default();
        let bases = BTreeMap::new();
        let report = run_sync(
            &backend,
            &NoopEvents,
            SyncInput {
                vault_root: root,
                selection: &selection(),
                root_id: "root",
                bases: &bases,
                existing_conflicts: &[],
                now_ms: 10,
                confirm_mass_deletion: false,
                max_transfer_bytes: MAX_TRANSFER_BYTES,
                max_sync_transfer_bytes: MAX_SYNC_TRANSFER_BYTES,
            },
        )
        .await
        .unwrap();

        assert_eq!(report.uploaded, 1);
        assert_eq!(report.base_puts.len(), 1);
        assert_eq!(backend.raw_file("notes/a.md").unwrap(), b"# Alpha\n");
    }

    #[tokio::test]
    async fn remote_only_files_are_downloaded_into_the_vault() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        ensure_vault_roots(root);
        let backend = MemoryBackend::default();
        backend.seed("notes/b.md", b"# Bravo\n");

        let report = run_sync(
            &backend,
            &NoopEvents,
            SyncInput {
                vault_root: root,
                selection: &selection(),
                root_id: "root",
                bases: &BTreeMap::new(),
                existing_conflicts: &[],
                now_ms: 10,
                confirm_mass_deletion: false,
                max_transfer_bytes: MAX_TRANSFER_BYTES,
                max_sync_transfer_bytes: MAX_SYNC_TRANSFER_BYTES,
            },
        )
        .await
        .unwrap();

        assert_eq!(report.downloaded, 1);
        assert_eq!(fs::read(root.join("notes/b.md")).unwrap(), b"# Bravo\n");
    }

    #[tokio::test]
    async fn identical_content_only_records_a_base() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        write_file(root, "notes/same.md", b"same");
        let backend = MemoryBackend::default();
        backend.seed("notes/same.md", b"same");

        let report = run_sync(
            &backend,
            &NoopEvents,
            SyncInput {
                vault_root: root,
                selection: &selection(),
                root_id: "root",
                bases: &BTreeMap::new(),
                existing_conflicts: &[],
                now_ms: 10,
                confirm_mass_deletion: false,
                max_transfer_bytes: MAX_TRANSFER_BYTES,
                max_sync_transfer_bytes: MAX_SYNC_TRANSFER_BYTES,
            },
        )
        .await
        .unwrap();

        assert_eq!(report.uploaded, 0);
        assert_eq!(report.downloaded, 0);
        assert_eq!(report.base_puts.len(), 1);
    }

    #[tokio::test]
    async fn both_modified_different_content_creates_a_conflict_copy() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        write_file(root, "notes/a.md", b"local");
        let backend = MemoryBackend::default();
        backend.seed("notes/a.md", b"remote");
        let mut bases = BTreeMap::new();
        bases.insert("notes/a.md".to_owned(), BaseState::new(md5_hex(b"base")));

        let report = run_sync(
            &backend,
            &NoopEvents,
            SyncInput {
                vault_root: root,
                selection: &selection(),
                root_id: "root",
                bases: &bases,
                existing_conflicts: &[],
                now_ms: 1_700_000_000_000,
                confirm_mass_deletion: false,
                max_transfer_bytes: MAX_TRANSFER_BYTES,
                max_sync_transfer_bytes: MAX_SYNC_TRANSFER_BYTES,
            },
        )
        .await
        .unwrap();

        assert_eq!(report.conflicts, 1);
        assert_eq!(report.new_conflicts.len(), 1);
        assert_eq!(backend.raw_file("notes/a.md").unwrap(), b"remote");
        let conflict = &report.new_conflicts[0];
        assert_eq!(conflict.reason, "both_modified");
        assert_eq!(
            fs::read(root.join(&conflict.conflict_path)).unwrap(),
            b"remote"
        );
    }

    #[tokio::test]
    async fn unchanged_deletions_are_propagated_conservatively() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        write_file(root, "notes/local.md", b"same");
        let backend = MemoryBackend::default();
        backend.seed("notes/remote.md", b"same");
        let mut bases = BTreeMap::new();
        bases.insert(
            "notes/local.md".to_owned(),
            BaseState::new(md5_hex(b"same")),
        );
        bases.insert(
            "notes/remote.md".to_owned(),
            BaseState::new(md5_hex(b"same")),
        );

        let selection = selection();
        let mut input = sync_input(root, &selection, &bases, 20);
        input.confirm_mass_deletion = true;
        let report = run_sync(&backend, &NoopEvents, input).await.unwrap();

        assert_eq!(report.tombstones.len(), 2);
        assert!(backend.raw_file("notes/remote.md").is_none());
        assert!(!root.join("notes/local.md").exists());
        assert!(root.join(".trash/notes/local.md").exists());
    }

    #[tokio::test]
    async fn index_cache_git_and_trash_are_never_synced() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        write_file(root, "notes/a.md", b"note");
        write_file(root, "notes/.git/config", b"git");
        write_file(root, ".trash/notes/old.md", b"old");
        write_file(root, ".sourisboard/vault.json", b"{}");
        write_file(root, "notes/cache.tmp", b"tmp");

        let backend = MemoryBackend::default();
        let report = run_sync(
            &backend,
            &NoopEvents,
            SyncInput {
                vault_root: root,
                selection: &selection(),
                root_id: "root",
                bases: &BTreeMap::new(),
                existing_conflicts: &[],
                now_ms: 10,
                confirm_mass_deletion: false,
                max_transfer_bytes: MAX_TRANSFER_BYTES,
                max_sync_transfer_bytes: MAX_SYNC_TRANSFER_BYTES,
            },
        )
        .await
        .unwrap();

        assert_eq!(report.uploaded, 1);
        let snapshot = backend.snapshot();
        assert!(snapshot.contains_key("notes/a.md"));
        assert!(!snapshot.keys().any(|path| path.contains(".git")));
        assert!(!snapshot.keys().any(|path| path.contains(".trash")));
        assert!(!snapshot.keys().any(|path| path.contains(".sourisboard")));
        assert!(!snapshot.keys().any(|path| path.ends_with(".tmp")));
    }

    #[tokio::test]
    async fn resolving_keep_both_uploads_original_and_copy() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        write_file(root, "notes/a.md", b"local");
        write_file(root, "notes/a (conflict 2026-12-09 123456).md", b"remote");
        let backend = MemoryBackend::default();
        backend.seed("notes/a.md", b"remote");
        let conflict = StoredConflict {
            path: "notes/a.md".to_owned(),
            conflict_path: "notes/a (conflict 2026-12-09 123456).md".to_owned(),
            reason: "both_modified".to_owned(),
        };

        let report = resolve_conflict(
            &backend,
            ResolveInput {
                vault_root: root,
                root_id: "root",
                conflict: &conflict,
                resolution: ConflictResolution::Both,
                now_ms: 10,
            },
        )
        .await
        .unwrap();

        assert_eq!(report.uploaded, 2);
        assert_eq!(report.base_puts.len(), 2);
        assert_eq!(backend.raw_file("notes/a.md").unwrap(), b"local");
        assert_eq!(
            backend
                .raw_file("notes/a (conflict 2026-12-09 123456).md")
                .unwrap(),
            b"remote"
        );
    }

    #[tokio::test]
    async fn missing_selected_roots_abort_without_deleting_remote_files() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        ensure_vault_roots(root);
        fs::remove_dir(root.join("drawings")).unwrap();
        let backend = MemoryBackend::default();
        backend.seed("notes/keep.md", b"keep");
        let mut bases = BTreeMap::new();
        bases.insert("notes/keep.md".to_owned(), BaseState::new(md5_hex(b"keep")));
        let selection = selection();

        let error = run_sync(
            &backend,
            &NoopEvents,
            sync_input(root, &selection, &bases, 10),
        )
        .await
        .unwrap_err();

        assert_eq!(error.code, SYNC_INCOMPLETE);
        assert_eq!(backend.raw_file("notes/keep.md").unwrap(), b"keep");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn unreadable_files_and_directories_abort_before_deletion() {
        use std::os::unix::fs::PermissionsExt as _;

        let directory = tempdir().unwrap();
        let root = directory.path();
        write_file(root, "notes/locked.md", b"locked");
        let locked = root.join("notes/locked.md");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        if fs::read(&locked).is_ok() {
            // Privileged test runners bypass file permissions.
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o600)).unwrap();
            return;
        }
        let backend = MemoryBackend::default();
        backend.seed("notes/remote.md", b"remote");
        let mut bases = BTreeMap::new();
        bases.insert(
            "notes/remote.md".to_owned(),
            BaseState::new(md5_hex(b"remote")),
        );
        let selection = selection();
        let error = run_sync(
            &backend,
            &NoopEvents,
            sync_input(root, &selection, &bases, 10),
        )
        .await
        .unwrap_err();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(error.code, SYNC_INCOMPLETE);
        assert_eq!(backend.raw_file("notes/remote.md").unwrap(), b"remote");

        let directory = tempdir().unwrap();
        let root = directory.path();
        write_file(root, "notes/secret/a.md", b"secret");
        let locked_dir = root.join("notes/secret");
        fs::set_permissions(&locked_dir, fs::Permissions::from_mode(0o000)).unwrap();
        if fs::read_dir(&locked_dir).is_ok() {
            fs::set_permissions(&locked_dir, fs::Permissions::from_mode(0o700)).unwrap();
            return;
        }
        let backend = MemoryBackend::default();
        backend.seed("notes/remote.md", b"remote");
        let error = run_sync(
            &backend,
            &NoopEvents,
            sync_input(root, &selection, &bases, 10),
        )
        .await
        .unwrap_err();
        fs::set_permissions(&locked_dir, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(error.code, SYNC_INCOMPLETE);
        assert_eq!(backend.raw_file("notes/remote.md").unwrap(), b"remote");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn symlink_replaced_files_abort_before_deletion() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        ensure_vault_roots(root);
        let outside = directory.path().join("outside.md");
        fs::write(&outside, b"outside").unwrap();
        std::os::unix::fs::symlink(&outside, root.join("notes/a.md")).unwrap();
        let backend = MemoryBackend::default();
        backend.seed("notes/a.md", b"remote");
        let mut bases = BTreeMap::new();
        bases.insert("notes/a.md".to_owned(), BaseState::new(md5_hex(b"remote")));
        let selection = selection();

        let error = run_sync(
            &backend,
            &NoopEvents,
            sync_input(root, &selection, &bases, 10),
        )
        .await
        .unwrap_err();

        assert_eq!(error.code, SYNC_INCOMPLETE);
        assert_eq!(backend.raw_file("notes/a.md").unwrap(), b"remote");
        assert_eq!(fs::read(&outside).unwrap(), b"outside");
    }

    #[tokio::test]
    async fn mass_remote_deletions_require_explicit_confirmation() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        ensure_vault_roots(root);
        let backend = MemoryBackend::default();
        let mut bases = BTreeMap::new();
        for index in 0..11 {
            let path = format!("notes/{index}.md");
            backend.seed(&path, b"unchanged");
            bases.insert(path, BaseState::new(md5_hex(b"unchanged")));
        }
        let selection = selection();

        let error = run_sync(
            &backend,
            &NoopEvents,
            sync_input(root, &selection, &bases, 10),
        )
        .await
        .unwrap_err();
        assert_eq!(error.code, MASS_DELETION_BLOCKED);
        assert_eq!(backend.snapshot().len(), 11);

        let mut input = sync_input(root, &selection, &bases, 11);
        input.confirm_mass_deletion = true;
        let report = run_sync(&backend, &NoopEvents, input).await.unwrap();
        assert_eq!(report.tombstones.len(), 11);
        assert!(backend.snapshot().is_empty());
    }

    #[tokio::test]
    async fn local_change_during_download_creates_a_conflict_instead_of_overwriting() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        ensure_vault_roots(root);
        let backend = MemoryBackend::default();
        backend.seed("notes/a.md", b"remote");
        *backend.mutate_before_download.lock().unwrap() =
            Some((root.join("notes/a.md"), b"sneaky local".to_vec()));
        let selection = selection();

        let report = run_sync(
            &backend,
            &NoopEvents,
            sync_input(root, &selection, &BTreeMap::new(), 1_700_000_000_000),
        )
        .await
        .unwrap();

        assert_eq!(report.conflicts, 1);
        assert_eq!(
            report.new_conflicts[0].reason,
            "local_changed_before_overwrite"
        );
        assert_eq!(fs::read(root.join("notes/a.md")).unwrap(), b"sneaky local");
        assert_eq!(
            fs::read(root.join(&report.new_conflicts[0].conflict_path)).unwrap(),
            b"sneaky local"
        );
        assert_eq!(backend.raw_file("notes/a.md").unwrap(), b"remote");
    }

    #[tokio::test]
    async fn remote_change_before_trash_surfaces_a_conflict() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        ensure_vault_roots(root);
        let backend = MemoryBackend::default();
        backend.seed("notes/gone.md", b"old");
        *backend.mutate_before_stat.lock().unwrap() = Some(b"changed".to_vec());
        let mut bases = BTreeMap::new();
        bases.insert("notes/gone.md".to_owned(), BaseState::new(md5_hex(b"old")));
        let selection = selection();

        let mut input = sync_input(root, &selection, &bases, 10);
        input.confirm_mass_deletion = true;
        let report = run_sync(&backend, &NoopEvents, input).await.unwrap();

        assert_eq!(report.tombstones.len(), 0);
        assert_eq!(report.last_error_code, Some(CONTENT_CONFLICT));
        assert_eq!(backend.raw_file("notes/gone.md").unwrap(), b"changed");
    }

    #[tokio::test]
    async fn oversized_downloads_are_rejected_before_writing() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        ensure_vault_roots(root);
        let backend = MemoryBackend::default();
        backend.seed("notes/big.md", b"more than four bytes");
        let selection = selection();
        let bases = BTreeMap::new();
        let mut input = sync_input(root, &selection, &bases, 10);
        input.max_transfer_bytes = 4;

        let report = run_sync(&backend, &NoopEvents, input).await.unwrap();

        assert_eq!(report.downloaded, 0);
        assert_eq!(report.last_error_code, Some(DOWNLOAD_TOO_LARGE));
        assert!(!root.join("notes/big.md").exists());
    }

    #[test]
    fn conflict_resolution_parser_defaults_to_keep_both() {
        assert_eq!(
            ConflictResolution::parse(None).unwrap(),
            ConflictResolution::Both
        );
        assert_eq!(
            ConflictResolution::parse(Some("keepLocal")).unwrap(),
            ConflictResolution::Local
        );
        assert_eq!(
            ConflictResolution::parse(Some("keepRemote")).unwrap(),
            ConflictResolution::Remote
        );
        assert!(ConflictResolution::parse(Some("overwrite")).is_err());
    }

    #[test]
    fn app_root_validation_requires_the_expected_folder_and_ownership() {
        let mut details = souris_drive::DriveFileDetails {
            id: "folder".to_owned(),
            name: Some(APP_FOLDER_NAME.to_owned()),
            mime_type: Some(souris_drive::FOLDER_MIME_TYPE.to_owned()),
            owned_by_me: Some(true),
            ..souris_drive::DriveFileDetails::default()
        };
        assert!(is_valid_app_root(&details));

        details.name = Some("Other".to_owned());
        assert!(!is_valid_app_root(&details));
        details.name = Some(APP_FOLDER_NAME.to_owned());
        details.owned_by_me = Some(false);
        assert!(!is_valid_app_root(&details));
        details.owned_by_me = Some(true);
        details.mime_type = Some("text/plain".to_owned());
        assert!(!is_valid_app_root(&details));
    }

    #[test]
    fn vault_root_validation_requires_expected_vault_name_and_ownership() {
        let mut details = souris_drive::DriveFileDetails {
            id: "vault-folder".to_owned(),
            name: Some("Work Notes".to_owned()),
            mime_type: Some(souris_drive::FOLDER_MIME_TYPE.to_owned()),
            owned_by_me: Some(true),
            ..souris_drive::DriveFileDetails::default()
        };
        assert!(is_valid_vault_root(&details, "Work Notes"));
        assert!(!is_valid_vault_root(&details, "Other Vault"));
        details.owned_by_me = Some(false);
        assert!(!is_valid_vault_root(&details, "Work Notes"));
    }

    #[test]
    fn path_helpers_map_mime_parents_and_names() {
        assert_eq!(mime_for_path("notes/a.md"), "text/markdown");
        assert_eq!(mime_for_path("drawings/a.excalidraw"), "application/json");
        assert_eq!(mime_for_path("assets/pic.PNG"), "image/png");
        assert_eq!(mime_for_path("assets/blob"), "application/octet-stream");
        assert_eq!(parent_relative("notes/a.md"), "notes");
        assert_eq!(parent_relative("a.md"), "");
        assert_eq!(file_name("notes/a.md"), "a.md");
        assert_eq!(md5_hex(b""), "d41d8cd98f00b204e9800998ecf8427e");
    }

    #[tokio::test]
    async fn preview_sync_counts_incoming_outgoing_and_conflicts_without_mutating() {
        let vault = tempdir().unwrap();
        let root = vault.path();
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("notes/local.md"), b"local only").unwrap();
        fs::write(root.join("notes/shared.md"), b"local edit").unwrap();

        let backend = MemoryBackend::default();
        backend.seed("notes/remote.md", b"remote only");
        backend.seed("notes/shared.md", b"remote edit");

        let selection = SyncSelection::new(["notes"]);
        let mut bases = BTreeMap::new();
        bases.insert("notes/shared.md".to_owned(), BaseState::new("old-hash"));

        let preview = preview_sync(&backend, sync_input(root, &selection, &bases, 30))
            .await
            .unwrap();

        assert_eq!(preview.incoming, 1);
        assert_eq!(preview.outgoing, 1);
        assert_eq!(preview.conflicts, 1);
        assert_eq!(preview.items.len(), 3);
        assert!(!root.join("notes/remote.md").exists());
        assert!(backend.raw_file("notes/local.md").is_none());
    }

    #[tokio::test]
    async fn pull_only_and_push_only_modes_only_apply_their_direction() {
        let vault = tempdir().unwrap();
        let root = vault.path();
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("notes/local.md"), b"local only").unwrap();

        let backend = MemoryBackend::default();
        backend.seed("notes/remote.md", b"remote only");

        let selection = SyncSelection::new(["notes"]);
        let bases = BTreeMap::new();

        let pull_report = run_sync_with_mode(
            &backend,
            &NoopEvents,
            sync_input(root, &selection, &bases, 20),
            SyncMode::PullOnly,
        )
        .await
        .unwrap();
        assert_eq!(pull_report.downloaded, 1);
        assert_eq!(pull_report.uploaded, 0);
        assert_eq!(
            fs::read(root.join("notes/remote.md")).unwrap(),
            b"remote only"
        );
        assert!(backend.raw_file("notes/local.md").is_none());

        let push_report = run_sync_with_mode(
            &backend,
            &NoopEvents,
            sync_input(root, &selection, &bases, 30),
            SyncMode::PushOnly,
        )
        .await
        .unwrap();
        assert_eq!(push_report.uploaded, 1);
        assert_eq!(push_report.downloaded, 0);
        assert_eq!(
            backend.raw_file("notes/local.md").as_deref(),
            Some(b"local only".as_slice())
        );
    }

    #[tokio::test]
    async fn download_single_file_writes_only_requested_file() {
        let vault = tempdir().unwrap();
        let root = vault.path();
        fs::create_dir_all(root.join("notes")).unwrap();

        let backend = MemoryBackend::default();
        backend.seed("notes/one.md", b"one");
        backend.seed("notes/two.md", b"two");

        let selection = SyncSelection::new(["notes"]);
        let bases = BTreeMap::new();

        let report = download_single_file(
            &backend,
            &NoopEvents,
            sync_input(root, &selection, &bases, 20),
            "notes/one.md",
        )
        .await
        .unwrap();

        assert_eq!(report.downloaded, 1);
        assert_eq!(fs::read(root.join("notes/one.md")).unwrap(), b"one");
        assert!(!root.join("notes/two.md").exists());
    }
}

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use souris_drive::{
    conflict_copy_name_unique, decide, normalize_relative_path, BaseState, ConflictKind, Decision,
    DriveClient, DriveFile, LocalState, RemoteState, SyncSelection, Tombstone,
};
use time::OffsetDateTime;
use walkdir::WalkDir;

use super::error::{DriveFailure, CONTENT_CONFLICT, DRIVE_ERROR, IO_ERROR};
use super::settings::StoredConflict;

pub(crate) const APP_FOLDER_NAME: &str = "SourisBoard";
pub(crate) const MAX_TRANSFER_BYTES: u64 = 64 * 1024 * 1024;

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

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
    async fn download(&self, file_id: &str) -> Result<Vec<u8>, DriveFailure>;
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

    async fn download(&self, file_id: &str) -> Result<Vec<u8>, DriveFailure> {
        self.client
            .download_file(file_id)
            .await
            .map_err(DriveFailure::from_drive)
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

pub(crate) async fn ensure_app_root(
    client: &DriveClient,
    current: Option<&str>,
) -> Result<String, DriveFailure> {
    if let Some(current) = current {
        match client.list_folder_page(current, None, Some(1)).await {
            Ok(_) => return Ok(current.to_owned()),
            Err(souris_drive::DriveError::NotFound { .. }) => {}
            Err(error) => return Err(DriveFailure::from_drive(error)),
        }
    }
    for file in list_all_files(client, "root").await? {
        if file.is_folder() && !file.is_trashed() && file.name.as_deref() == Some(APP_FOLDER_NAME) {
            return Ok(file.id);
        }
    }
    let folder = client
        .create_folder(APP_FOLDER_NAME, None)
        .await
        .map_err(DriveFailure::from_drive)?;
    Ok(folder.id)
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
    pub abs_path: PathBuf,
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
}

struct PlanItem {
    path: String,
    decision: Decision,
    local: Option<LocalFile>,
    remote: Option<RemoteEntry>,
}

pub(crate) async fn run_sync<R: RemoteBackend>(
    backend: &R,
    events: &dyn SyncEvents,
    input: SyncInput<'_>,
) -> Result<SyncReport, DriveFailure> {
    let listing = backend.list_tree(input.root_id).await?;
    let mut report = SyncReport::default();
    let mut skip_paths: BTreeSet<String> = input
        .existing_conflicts
        .iter()
        .map(|conflict| conflict.conflict_path.clone())
        .collect();
    let locals = scan_local(
        input.vault_root,
        input.selection,
        &skip_paths,
        events,
        &mut report,
    );

    let mut paths: BTreeSet<String> = locals.keys().cloned().collect();
    paths.extend(listing.files.keys().cloned());
    paths.extend(input.bases.keys().cloned());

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

    let total = plan.len();
    let mut listing = listing;
    for (index, item) in plan.iter().enumerate() {
        let mut context = ApplyContext {
            backend,
            events,
            vault_root: input.vault_root,
            listing: &mut listing,
            report: &mut report,
            skip_paths: &mut skip_paths,
            now_ms: input.now_ms,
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
        let local = item
            .local
            .as_ref()
            .ok_or_else(|| DriveFailure::io("local file disappeared during sync"))?;
        let content = read_local_bytes(&local.abs_path)?;
        let parent = parent_relative(&item.path);
        let parent_id = ensure_remote_dir(self.backend, self.listing, &parent).await?;
        let name = file_name(&item.path);
        let mime_type = mime_for_path(name);
        let remote = match &item.remote {
            Some(existing) => {
                self.backend
                    .replace(&existing.id, mime_type, &content)
                    .await?
            }
            None => {
                self.backend
                    .upload_new(&parent_id, name, mime_type, &content)
                    .await?
            }
        };
        let hash = md5_hex(&content);
        let local_ms = file_mtime_ms(&local.abs_path).unwrap_or(local.modified_ms);
        self.report.base_puts.push(BasePut {
            path: item.path.clone(),
            base: make_base(&hash, Some(local_ms), remote.modified_ms),
            remote_id: Some(remote.id.clone()),
        });
        self.listing.files.insert(
            item.path.clone(),
            RemoteEntry {
                id: remote.id,
                rel_path: item.path.clone(),
                md5: Some(hash),
                modified_ms: remote.modified_ms,
                size: Some(content.len() as u64),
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
        if remote.size.is_some_and(|size| size > MAX_TRANSFER_BYTES) {
            return Err(DriveFailure::new(
                IO_ERROR,
                format!("{} exceeds the 64 MiB in-memory transfer limit", item.path),
            ));
        }
        let content = self.backend.download(&remote.id).await?;
        if content.len() as u64 > MAX_TRANSFER_BYTES {
            return Err(DriveFailure::new(
                IO_ERROR,
                format!("{} exceeds the 64 MiB in-memory transfer limit", item.path),
            ));
        }
        let destination = self.vault_root.join(&item.path);
        write_bytes_atomic(&destination, &content)?;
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
        let local = item
            .local
            .as_ref()
            .ok_or_else(|| DriveFailure::io("local file disappeared during sync"))?;
        let conflict_path =
            unique_conflict_path(self.vault_root, self.listing, &item.path, self.now_ms);
        match kind {
            ConflictKind::RemoteDeletedLocalModified => {
                let content = read_local_bytes(&local.abs_path)?;
                let destination = self.vault_root.join(&conflict_path);
                write_bytes_atomic(&destination, &content)?;
                let parent = parent_relative(&item.path);
                let parent_id = ensure_remote_dir(self.backend, self.listing, &parent).await?;
                let remote = self
                    .backend
                    .upload_new(
                        &parent_id,
                        file_name(&item.path),
                        mime_for_path(&item.path),
                        &content,
                    )
                    .await?;
                let hash = md5_hex(&content);
                let local_ms = file_mtime_ms(&local.abs_path).unwrap_or(local.modified_ms);
                self.report.base_puts.push(BasePut {
                    path: item.path.clone(),
                    base: make_base(&hash, Some(local_ms), remote.modified_ms),
                    remote_id: Some(remote.id.clone()),
                });
                self.listing.files.insert(
                    item.path.clone(),
                    RemoteEntry {
                        id: remote.id,
                        rel_path: item.path.clone(),
                        md5: Some(hash),
                        modified_ms: remote.modified_ms,
                        size: Some(content.len() as u64),
                    },
                );
            }
            ConflictKind::BothCreatedDifferent | ConflictKind::BothModified => {
                let remote = item.remote.as_ref().ok_or_else(|| {
                    DriveFailure::new(DRIVE_ERROR, "remote file disappeared during sync")
                })?;
                if remote.size.is_some_and(|size| size > MAX_TRANSFER_BYTES) {
                    return Err(DriveFailure::new(
                        IO_ERROR,
                        format!("{} exceeds the 64 MiB in-memory transfer limit", item.path),
                    ));
                }
                let content = self.backend.download(&remote.id).await?;
                if content.len() as u64 > MAX_TRANSFER_BYTES {
                    return Err(DriveFailure::new(
                        IO_ERROR,
                        format!("{} exceeds the 64 MiB in-memory transfer limit", item.path),
                    ));
                }
                let destination = self.vault_root.join(&conflict_path);
                write_bytes_atomic(&destination, &content)?;
            }
        }
        let conflict = StoredConflict {
            path: item.path.clone(),
            conflict_path: conflict_path.clone(),
            reason: conflict_reason(kind).to_owned(),
        };
        self.skip_paths.insert(conflict_path.clone());
        self.report.new_conflicts.push(conflict);
        self.report.conflicts += 1;
        self.events.conflict(&item.path, &conflict_path);
        Ok(())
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
    let mut listing = backend.list_tree(input.root_id).await?;
    let mut report = SyncReport::default();
    let path = input.conflict.path.as_str();
    let conflict_path = input.conflict.conflict_path.as_str();
    if !normalize_relative_path(path).is_some_and(|path| !path.is_empty()) {
        return Err(DriveFailure::new(DRIVE_ERROR, "invalid conflict path"));
    }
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
            let content = backend.download(&remote.id).await?;
            if content.len() as u64 > MAX_TRANSFER_BYTES {
                return Err(DriveFailure::new(
                    IO_ERROR,
                    "remote file exceeds the 64 MiB in-memory transfer limit",
                ));
            }
            let destination = input.vault_root.join(path);
            write_bytes_atomic(&destination, &content)?;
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

fn scan_local(
    vault_root: &Path,
    selection: &SyncSelection,
    skip_paths: &BTreeSet<String>,
    events: &dyn SyncEvents,
    report: &mut SyncReport,
) -> BTreeMap<String, LocalFile> {
    let mut files = BTreeMap::new();
    for root in &selection.roots {
        let start = vault_root.join(root);
        if !start.exists() {
            continue;
        }
        for entry in WalkDir::new(&start).follow_links(false) {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    report.errors += 1;
                    report.last_error_code = Some(IO_ERROR);
                    events.error(IO_ERROR, &format!("failed to walk the vault: {error}"));
                    continue;
                }
            };
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let Ok(relative) = path.strip_prefix(vault_root) else {
                continue;
            };
            let Some(relative) = normalize_relative_path(&relative.to_string_lossy()) else {
                continue;
            };
            if !selection.is_selected(&relative) || skip_paths.contains(&relative) {
                continue;
            }
            let metadata = match entry.metadata() {
                Ok(metadata) => metadata,
                Err(error) => {
                    report.errors += 1;
                    report.last_error_code = Some(IO_ERROR);
                    events.error(IO_ERROR, &format!("failed to inspect {relative}: {error}"));
                    continue;
                }
            };
            if !metadata.is_file() {
                continue;
            }
            if metadata.len() > MAX_TRANSFER_BYTES {
                report.errors += 1;
                report.last_error_code = Some(IO_ERROR);
                events.error(
                    IO_ERROR,
                    &format!("{relative} exceeds the 64 MiB in-memory transfer limit"),
                );
                continue;
            }
            let content = match fs::read(path) {
                Ok(content) => content,
                Err(error) => {
                    report.errors += 1;
                    report.last_error_code = Some(IO_ERROR);
                    events.error(IO_ERROR, &format!("failed to read {relative}: {error}"));
                    continue;
                }
            };
            files.insert(
                relative,
                LocalFile {
                    abs_path: path.to_path_buf(),
                    md5: md5_hex(&content),
                    modified_ms: metadata_ms(&metadata).unwrap_or(0),
                },
            );
        }
    }
    files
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
    let path = vault_root.join(relative);
    let bytes = read_local_bytes(&path)?;
    Ok(LocalBytes {
        md5: md5_hex(&bytes),
        modified_ms: file_mtime_ms(&path).unwrap_or(0),
        bytes,
    })
}

fn write_bytes_atomic(path: &Path, content: &[u8]) -> Result<(), DriveFailure> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            DriveFailure::io(format!("failed to create {}: {error}", parent.display()))
        })?;
    }
    let suffix = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".to_owned());
    let temp = path.with_file_name(format!(
        ".{file_name}.souris-tmp-{}-{suffix}",
        std::process::id()
    ));
    {
        let mut file = fs::File::create(&temp).map_err(|error| {
            DriveFailure::io(format!("failed to create {}: {error}", temp.display()))
        })?;
        file.write_all(content)
            .map_err(|error| DriveFailure::io(format!("failed to write {file_name}: {error}")))?;
        file.sync_all().ok();
    }
    if let Err(first) = fs::rename(&temp, path) {
        if path.exists() {
            fs::remove_file(path).map_err(|error| {
                let _ = fs::remove_file(&temp);
                DriveFailure::io(format!("failed to replace {file_name}: {error}"))
            })?;
            fs::rename(&temp, path).map_err(|error| {
                let _ = fs::remove_file(&temp);
                DriveFailure::io(format!("failed to replace {file_name}: {error}"))
            })?;
        } else {
            let _ = fs::remove_file(&temp);
            return Err(DriveFailure::io(format!(
                "failed to write {file_name}: {first}"
            )));
        }
    }
    Ok(())
}

fn move_local_to_trash(vault_root: &Path, relative: &str, now_ms: i64) -> Result<(), DriveFailure> {
    let source = vault_root.join(relative);
    let mut destination = vault_root.join(".trash").join(relative);
    if destination.exists() {
        let parent = destination
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| vault_root.join(".trash"));
        let existing: Vec<String> = fs::read_dir(&parent)
            .map(|entries| {
                entries
                    .filter_map(Result::ok)
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        let name = conflict_copy_name_unique(file_name(relative), conflict_time(now_ms), existing);
        destination = parent.join(name);
    }
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            DriveFailure::io(format!("failed to create the local trash: {error}"))
        })?;
    }
    fs::rename(&source, &destination).map_err(|error| {
        DriveFailure::io(format!(
            "failed to move {relative} to the local trash: {error}"
        ))
    })?;
    Ok(())
}

fn remove_local_copy(
    vault_root: &Path,
    path: &str,
    conflict_path: &str,
) -> Result<(), DriveFailure> {
    if path == conflict_path {
        return Ok(());
    }
    match fs::remove_file(vault_root.join(conflict_path)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(DriveFailure::io(format!(
            "failed to remove the conflict copy {conflict_path}: {error}"
        ))),
    }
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
    let local_parent = if parent.is_empty() {
        vault_root.to_path_buf()
    } else {
        vault_root.join(&parent)
    };
    if let Ok(entries) = fs::read_dir(local_parent) {
        existing.extend(
            entries
                .filter_map(Result::ok)
                .map(|entry| entry.file_name().to_string_lossy().into_owned()),
        );
    }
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

        async fn download(&self, file_id: &str) -> Result<Vec<u8>, DriveFailure> {
            let drive = self.drive.lock().unwrap();
            drive
                .files
                .get(file_id)
                .map(|file| file.content.clone())
                .ok_or_else(|| DriveFailure::new(DRIVE_ERROR, "missing fake file"))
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

    fn write_file(root: &Path, relative: &str, content: &[u8]) {
        let path = root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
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

        let report = run_sync(
            &backend,
            &NoopEvents,
            SyncInput {
                vault_root: root,
                selection: &selection(),
                root_id: "root",
                bases: &bases,
                existing_conflicts: &[],
                now_ms: 20,
            },
        )
        .await
        .unwrap();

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
}

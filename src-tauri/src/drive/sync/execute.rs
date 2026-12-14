use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use souris_drive::{normalize_relative_path, ConflictKind, Decision, Tombstone};

use super::local::{
    ensure_remote_dir, file_mtime_ms, file_name, make_base, md5_hex, metadata_ms, mime_for_path,
    move_local_to_trash, parent_relative, read_local_bytes, read_local_file, remove_local_copy,
    unique_conflict_path, LocalBytes,
};
use super::plan::{
    build_sync_plan_from_listing, include_decision, BasePut, LocalFile, PlanItem, SyncInput,
    SyncMode, SyncReport,
};
use super::remote::{RemoteBackend, RemoteEntry, RemoteListing, SyncEvents};
use super::{MAX_REMOTE_DELETIONS, MAX_TRANSFER_BYTES};
use crate::drive::error::{
    DriveFailure, CONTENT_CONFLICT, DOWNLOAD_TOO_LARGE, DRIVE_ERROR, MASS_DELETION_BLOCKED,
};
use crate::drive::fs_safe;
use crate::drive::settings::{validate_conflict_pair, StoredConflict};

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

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use souris_drive::{
    decide, BaseState, Decision, LocalState, RemoteState, SyncSelection, Tombstone,
};

use super::local::scan_local;
use super::remote::{RemoteBackend, RemoteEntry, RemoteListing, SyncEvents};
use crate::drive::error::{DriveFailure, SYNC_INCOMPLETE};
use crate::drive::settings::{validate_conflict_pair, StoredConflict};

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

pub(super) struct PlanItem {
    pub(super) path: String,
    pub(super) decision: Decision,
    pub(super) local: Option<LocalFile>,
    pub(super) remote: Option<RemoteEntry>,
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

pub(super) struct PlannedSync {
    pub(super) listing: RemoteListing,
    pub(super) skip_paths: BTreeSet<String>,
    pub(super) tracked_files: BTreeSet<String>,
    pub(super) plan: Vec<PlanItem>,
    pub(super) report: SyncReport,
}

struct NoopSyncEvents;

impl SyncEvents for NoopSyncEvents {
    fn progress(&self, _phase: &str, _path: Option<&str>, _done: usize, _total: usize) {}
    fn conflict(&self, _path: &str, _conflict_path: &str) {}
    fn error(&self, _code: &str, _message: &str) {}
}

pub(super) fn build_sync_plan_from_listing(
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

pub(super) fn include_decision(mode: SyncMode, decision: Decision) -> bool {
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

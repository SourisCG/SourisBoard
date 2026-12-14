use super::local::{file_name, mime_for_path, parent_relative};
use super::remote::{is_valid_app_root, is_valid_vault_root, RemoteBackend, RemoteFileInfo};
use crate::drive::error::{
    DriveFailure, CONTENT_CONFLICT, DOWNLOAD_TOO_LARGE, DRIVE_ERROR, MASS_DELETION_BLOCKED,
    SYNC_INCOMPLETE,
};
use crate::drive::settings::StoredConflict;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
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
    SyncSelection::new(["notes", "drawings", "canvases", "assets"]).with_exclude(DEFAULT_EXCLUDES)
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

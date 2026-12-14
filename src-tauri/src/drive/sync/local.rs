use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use souris_core::fsutil::resolve_within;
use souris_drive::{conflict_copy_name_unique, normalize_relative_path, BaseState, SyncSelection};
use time::OffsetDateTime;
use walkdir::WalkDir;

use super::plan::{LocalFile, SyncReport};
use super::remote::{RemoteBackend, RemoteListing, SyncEvents};
use super::MAX_TRANSFER_BYTES;
use crate::drive::error::{DriveFailure, CONTENT_CONFLICT, DRIVE_ERROR, IO_ERROR};
use crate::drive::fs_safe;
use crate::drive::settings::validate_conflict_pair;

pub(super) struct LocalScan {
    pub(super) files: BTreeMap<String, LocalFile>,
    pub(super) complete: bool,
}

pub(super) fn report_scan_error(report: &mut SyncReport, events: &dyn SyncEvents, message: String) {
    report.errors += 1;
    report.last_error_code = Some(IO_ERROR);
    events.error(IO_ERROR, &message);
}

pub(super) fn scan_local(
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

pub(super) fn make_base(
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

pub(super) fn read_local_bytes(path: &Path) -> Result<Vec<u8>, DriveFailure> {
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

pub(super) struct LocalBytes {
    pub(super) bytes: Vec<u8>,
    pub(super) md5: String,
    pub(super) modified_ms: i64,
}

pub(super) fn read_local_file(
    vault_root: &Path,
    relative: &str,
) -> Result<LocalBytes, DriveFailure> {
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

pub(super) fn move_local_to_trash(
    vault_root: &Path,
    relative: &str,
    now_ms: i64,
) -> Result<(), DriveFailure> {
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

pub(super) fn remove_local_copy(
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

pub(super) async fn ensure_remote_dir<R: RemoteBackend>(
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

pub(super) fn unique_conflict_path(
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

pub(super) fn conflict_time(now_ms: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(now_ms) * 1_000_000)
        .unwrap_or_else(|_| OffsetDateTime::now_utc())
}

pub(super) fn parent_relative(path: &str) -> String {
    path.rsplit_once('/')
        .map(|(parent, _)| parent.to_owned())
        .unwrap_or_default()
}

pub(super) fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

pub(crate) fn md5_hex(content: &[u8]) -> String {
    format!("{:x}", md5::compute(content))
}

pub(super) fn metadata_ms(metadata: &fs::Metadata) -> Option<i64> {
    let modified = metadata.modified().ok()?;
    let elapsed = modified.duration_since(std::time::UNIX_EPOCH).ok()?;
    i64::try_from(elapsed.as_millis()).ok()
}

pub(super) fn file_mtime_ms(path: &Path) -> Option<i64> {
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

//! Debounced vault watcher.
//!
//! The desktop app keeps its index in sync with changes made outside the app
//! (editors, sync clients, filesystem tools). Rather than pulling in a native
//! notification crate, this module polls the active vault on a short interval,
//! diffs the Markdown files against the previous scan, and incrementally syncs
//! only the paths that were created, modified, or removed.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use walkdir::WalkDir;

use crate::state::AppState;

const EVENT_VAULT_CHANGED: &str = "vault://changed";
const POLL_INTERVAL: Duration = Duration::from_millis(2500);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FileState {
    mtime: i64,
    len: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultChangedEvent {
    paths: Vec<String>,
}

/// Starts the background watcher for the currently active vault.
pub(crate) fn spawn(app: AppHandle, state: AppState) {
    let result = thread::Builder::new()
        .name("sourisboard-vault-watcher".to_owned())
        .spawn(move || watch_loop(app, state));
    if let Err(error) = result {
        eprintln!("failed to start vault watcher: {error}");
    }
}

fn watch_loop(app: AppHandle, state: AppState) {
    let mut known: HashMap<PathBuf, FileState> = HashMap::new();
    let mut watched_root: Option<PathBuf> = None;
    let mut initialized = false;

    loop {
        thread::sleep(POLL_INTERVAL);

        let root = match state.lock_active() {
            Ok(guard) => guard
                .as_ref()
                .map(|active| active.vault.path().to_path_buf()),
            Err(_) => continue,
        };
        let Some(root) = root else {
            known.clear();
            watched_root = None;
            initialized = false;
            continue;
        };

        if watched_root.as_deref() != Some(root.as_path()) {
            known.clear();
            watched_root = Some(root.clone());
            initialized = false;
        }

        let current = scan_markdown_files(&root);

        if !initialized {
            // Baseline: index anything that changed while the app was closed.
            let paths = relative_paths(&root, current.keys());
            for path in &paths {
                let _ = sync_note(&state, path);
            }
            known = current;
            initialized = true;
            continue;
        }

        let mut changed = BTreeSet::new();
        for (path, file_state) in &current {
            if known.get(path) != Some(file_state) {
                if let Some(relative) = relative_path(&root, path) {
                    changed.insert(relative);
                }
            }
        }
        for path in known.keys() {
            if !current.contains_key(path) {
                if let Some(relative) = relative_path(&root, path) {
                    changed.insert(relative);
                }
            }
        }

        known = current;

        if changed.is_empty() {
            continue;
        }

        let paths = filter_self_saved_paths(&state, changed.into_iter().collect());
        if paths.is_empty() {
            continue;
        }
        let mut synced = false;
        for path in &paths {
            if sync_note(&state, path).is_ok() {
                synced = true;
            }
        }

        if synced {
            let _ = app.emit(EVENT_VAULT_CHANGED, VaultChangedEvent { paths });
        }
    }
}

fn filter_self_saved_paths(state: &AppState, paths: Vec<String>) -> Vec<String> {
    state
        .with_active(|active| {
            Ok(paths
                .into_iter()
                .filter(|path| !active.consume_self_saved(path))
                .collect())
        })
        .unwrap_or_default()
}

fn sync_note(state: &AppState, relative: &str) -> Result<bool, String> {
    state.with_active(|active| {
        let root = active.vault.path().to_path_buf();
        active
            .index
            .sync_note_path(root, relative)
            .map_err(|error| error.code().to_owned())
    })
}

fn scan_markdown_files(root: &Path) -> HashMap<PathBuf, FileState> {
    let mut files = HashMap::new();
    let walker = WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_dir() {
                let name = entry.file_name().to_string_lossy();
                return !name.starts_with('.');
            }
            true
        });

    for entry in walker.flatten() {
        if !entry.file_type().is_file() || !has_markdown_extension(entry.path()) {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        files.insert(
            entry.path().to_path_buf(),
            FileState {
                mtime: modified_millis(&metadata),
                len: metadata.len(),
            },
        );
    }

    files
}

fn relative_paths<'a>(root: &Path, paths: impl Iterator<Item = &'a PathBuf>) -> BTreeSet<String> {
    let mut relative = BTreeSet::new();
    for path in paths {
        if let Some(path) = relative_path(root, path) {
            relative.insert(path);
        }
    }
    relative
}

fn relative_path(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    let parts: Vec<String> = relative
        .components()
        .map(|component| component.as_os_str().to_string_lossy().into_owned())
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn has_markdown_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.eq_ignore_ascii_case("md"))
        .unwrap_or(false)
}

fn modified_millis(metadata: &std::fs::Metadata) -> i64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
#[path = "unit_tests/watcher.rs"]
mod tests;

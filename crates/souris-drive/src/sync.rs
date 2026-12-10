//! Pure sync model for reconciling local files with Google Drive.
//!
//! The decision function is deliberately side-effect free. Hosts perform the
//! actual uploads/downloads/deletes, which makes conflict policy directly
//! testable and keeps secrets and filesystem access out of this crate.

use std::collections::{BTreeMap, HashSet};

use globset::GlobBuilder;
use serde::{Deserialize, Serialize};
use time::macros::format_description;
use time::OffsetDateTime;

/// Local file state used by [`decide`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalState {
    /// Whether the file currently exists locally.
    pub exists: bool,
    /// MD5 of the content when known. Google exposes MD5 for binary files.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_hash: Option<String>,
    /// Local modification time in Unix milliseconds, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modified_ms: Option<i64>,
}

impl LocalState {
    /// A present local file with a known content hash.
    pub fn present(content_hash: impl Into<String>, modified_ms: i64) -> Self {
        Self {
            exists: true,
            content_hash: Some(content_hash.into()),
            modified_ms: Some(modified_ms),
        }
    }

    /// A present local file whose hash has not been computed yet.
    pub fn present_unknown(modified_ms: i64) -> Self {
        Self {
            exists: true,
            content_hash: None,
            modified_ms: Some(modified_ms),
        }
    }

    /// A missing local file.
    pub fn missing() -> Self {
        Self {
            exists: false,
            content_hash: None,
            modified_ms: None,
        }
    }

    /// Whether the file exists.
    pub fn is_present(&self) -> bool {
        self.exists
    }
}

/// Remote Drive file state used by [`decide`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteState {
    /// Whether a Drive record exists (it may still be trashed).
    pub exists: bool,
    /// Whether the Drive record is in the trash.
    #[serde(default)]
    pub trashed: bool,
    /// Google Drive MD5 checksum, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_hash: Option<String>,
    /// Remote modification time in Unix milliseconds, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modified_ms: Option<i64>,
}

impl RemoteState {
    /// An available (not trashed) remote file with a known checksum.
    pub fn present(content_hash: impl Into<String>, modified_ms: i64) -> Self {
        Self {
            exists: true,
            trashed: false,
            content_hash: Some(content_hash.into()),
            modified_ms: Some(modified_ms),
        }
    }

    /// An available remote file whose checksum is unavailable (e.g. a Google Doc).
    pub fn present_unknown(modified_ms: i64) -> Self {
        Self {
            exists: true,
            trashed: false,
            content_hash: None,
            modified_ms: Some(modified_ms),
        }
    }

    /// A trashed remote file.
    pub fn trashed(modified_ms: i64) -> Self {
        Self {
            exists: true,
            trashed: true,
            content_hash: None,
            modified_ms: Some(modified_ms),
        }
    }

    /// A remote file that is gone from the changes feed.
    pub fn missing() -> Self {
        Self {
            exists: false,
            trashed: false,
            content_hash: None,
            modified_ms: None,
        }
    }

    /// Whether the file exists and is not in the trash.
    pub fn is_available(&self) -> bool {
        self.exists && !self.trashed
    }
}

/// Last successfully synced content state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BaseState {
    /// Content hash observed when both sides last matched.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_hash: Option<String>,
    /// Local modification time recorded during the last sync.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_modified_ms: Option<i64>,
    /// Remote modification time recorded during the last sync.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_modified_ms: Option<i64>,
}

impl BaseState {
    /// Creates a base state from a known content hash.
    pub fn new(content_hash: impl Into<String>) -> Self {
        Self {
            content_hash: Some(content_hash.into()),
            local_modified_ms: None,
            remote_modified_ms: None,
        }
    }

    /// Records both side timestamps, used as a fallback when hashes are absent.
    pub fn with_timestamps(mut self, local_modified_ms: i64, remote_modified_ms: i64) -> Self {
        self.local_modified_ms = Some(local_modified_ms);
        self.remote_modified_ms = Some(remote_modified_ms);
        self
    }

    fn matches_local(&self, local: &LocalState) -> bool {
        match (&self.content_hash, &local.content_hash) {
            (Some(base), Some(local)) => base == local,
            _ => match (self.local_modified_ms, local.modified_ms) {
                (Some(base), Some(local)) => base == local,
                _ => false,
            },
        }
    }

    fn matches_remote(&self, remote: &RemoteState) -> bool {
        match (&self.content_hash, &remote.content_hash) {
            (Some(base), Some(remote)) => base == remote,
            _ => match (self.remote_modified_ms, remote.modified_ms) {
                (Some(base), Some(remote)) => base == remote,
                _ => false,
            },
        }
    }
}

/// Why a conflict copy is required.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictKind {
    /// Both sides appeared independently with different content.
    BothCreatedDifferent,
    /// Both sides changed after the last sync and now differ.
    BothModified,
    /// The remote file was deleted/trashed while local content changed.
    RemoteDeletedLocalModified,
}

/// The action a host should perform for one sync item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "decision", content = "kind", rename_all = "snake_case")]
pub enum Decision {
    /// Nothing to transfer and no manifest change.
    Noop,
    /// Both sides already have identical content; record a new base.
    Identical,
    /// Upload local content to Drive.
    Upload,
    /// Download remote content to the local file.
    Download,
    /// Delete the local file because it was unchanged while remote was deleted.
    DeleteLocal,
    /// Delete the remote file because it was unchanged while local was deleted.
    DeleteRemote,
    /// Both sides are gone; remove the manifest/base entry.
    DropBase,
    /// Local was deleted but remote changed: restore remote to local.
    RestoreLocal,
    /// Keep both contents by creating a conflict copy.
    ConflictKeepBoth(ConflictKind),
}

impl Decision {
    /// Returns whether the host must resolve a conflict.
    pub fn is_conflict(self) -> bool {
        matches!(self, Self::ConflictKeepBoth(_))
    }
}

/// Computes the safe action for one file.
///
/// Data-loss rules are intentionally conservative:
/// - both sides different after independent changes always produce
///   [`Decision::ConflictKeepBoth`];
/// - a deletion is only propagated when the surviving side still matches the
///   last synced base;
/// - local deletion plus a remote modification restores the remote file instead
///   of deleting the changed remote content;
/// - remote deletion plus a local modification keeps the local content as a
///   conflict copy instead of deleting it.
pub fn decide(local: LocalState, remote: RemoteState, base: Option<BaseState>) -> Decision {
    let local_present = local.is_present();
    let remote_present = remote.is_available();

    match (local_present, remote_present, base) {
        (false, false, None) => Decision::Noop,
        (false, false, Some(_)) => Decision::DropBase,
        (true, false, None) => Decision::Upload,
        (false, true, None) => Decision::Download,
        (true, false, Some(base)) => {
            if base.matches_local(&local) {
                Decision::DeleteLocal
            } else {
                Decision::ConflictKeepBoth(ConflictKind::RemoteDeletedLocalModified)
            }
        }
        (false, true, Some(base)) => {
            if base.matches_remote(&remote) {
                Decision::DeleteRemote
            } else {
                Decision::RestoreLocal
            }
        }
        (true, true, None) => {
            if same_content(&local, &remote) {
                Decision::Identical
            } else {
                Decision::ConflictKeepBoth(ConflictKind::BothCreatedDifferent)
            }
        }
        (true, true, Some(base)) => {
            let local_changed = !base.matches_local(&local);
            let remote_changed = !base.matches_remote(&remote);
            let identical = same_content(&local, &remote);

            if !local_changed && !remote_changed {
                Decision::Noop
            } else if identical {
                Decision::Identical
            } else {
                match (local_changed, remote_changed) {
                    (true, false) => Decision::Upload,
                    (false, true) => Decision::Download,
                    (true, true) => Decision::ConflictKeepBoth(ConflictKind::BothModified),
                    (false, false) => Decision::Noop,
                }
            }
        }
    }
}

fn same_content(local: &LocalState, remote: &RemoteState) -> bool {
    match (&local.content_hash, &remote.content_hash) {
        (Some(local), Some(remote)) => local == remote,
        _ => false,
    }
}

/// Include/exclude rules for a sync run.
///
/// With no roots configured nothing is selected: hosts must opt in to each
/// synchronized root. [`SyncSelection::all`] explicitly selects the whole tree.
/// Includes and excludes are globs matched against the full normalized relative
/// path (for example `Notes/**/*.md`), and excludes always win over includes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSelection {
    /// Selected root paths. An empty string root means the whole tree.
    #[serde(default)]
    pub roots: Vec<String>,
    /// Optional include globs. Empty means all paths under the roots.
    #[serde(default)]
    pub include: Vec<String>,
    /// Exclude globs. These take precedence over roots and includes.
    #[serde(default)]
    pub exclude: Vec<String>,
}

impl SyncSelection {
    /// Creates a selection rooted at the given paths.
    pub fn new<I, S>(roots: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Self {
            roots: roots.into_iter().map(Into::into).collect(),
            include: Vec::new(),
            exclude: Vec::new(),
        }
    }

    /// Selects the entire relative tree.
    pub fn all() -> Self {
        Self::new([""])
    }

    /// Adds include globs.
    pub fn with_include<I, S>(mut self, include: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        self.include = include.into_iter().map(Into::into).collect();
        self
    }

    /// Adds exclude globs.
    pub fn with_exclude<I, S>(mut self, exclude: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        self.exclude = exclude.into_iter().map(Into::into).collect();
        self
    }

    /// Returns whether a relative slash-separated path is selected.
    pub fn is_selected(&self, path: &str) -> bool {
        let Some(path) = normalize_relative_path(path) else {
            return false;
        };
        let root_match = self.roots.iter().any(|root| {
            normalize_relative_path(root).is_some_and(|root| path_is_under(&path, &root))
        });
        if !root_match {
            return false;
        }
        if self
            .exclude
            .iter()
            .any(|pattern| glob_matches(pattern, &path))
        {
            return false;
        }
        if self.include.is_empty() {
            return true;
        }
        self.include
            .iter()
            .any(|pattern| glob_matches(pattern, &path))
    }
}

/// Normalizes a relative path to slash separators and removes `.` and empty
/// components.
///
/// Paths are rejected when they are absolute, contain `..`, NUL/control
/// characters, Windows drive prefixes, `:`, backslashes that cannot be safely
/// normalized, reserved Windows device names, or components with trailing dots
/// or spaces.
pub fn normalize_relative_path(path: &str) -> Option<String> {
    if path.contains('\0') || path.chars().any(char::is_control) {
        return None;
    }
    let path = path.replace('\\', "/");
    if path.starts_with('/') {
        return None;
    }
    let mut parts = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            part => {
                if part.contains(':') {
                    return None;
                }
                if part.ends_with('.') || part.ends_with(' ') {
                    return None;
                }
                let stem = part.split('.').next().unwrap_or(part);
                if is_windows_reserved(stem) {
                    return None;
                }
                parts.push(part);
            }
        }
    }
    Some(parts.join("/"))
}

fn path_is_under(path: &str, root: &str) -> bool {
    if root.is_empty() {
        return true;
    }
    path == root
        || path
            .strip_prefix(root)
            .is_some_and(|rest| rest.starts_with('/'))
}

fn glob_matches(pattern: &str, path: &str) -> bool {
    let mut builder = GlobBuilder::new(pattern);
    builder.literal_separator(true).backslash_escape(false);
    builder
        .build()
        .map(|glob| glob.compile_matcher().is_match(path))
        .unwrap_or(false)
}

/// Formats the conflict timestamp as `YYYY-MM-DD HHMMSS` (no colon, so it is
/// valid on Windows and Unix filesystems).
pub fn conflict_timestamp(at: OffsetDateTime) -> String {
    at.format(format_description!(
        "[year]-[month]-[day] [hour][minute][second]"
    ))
    .unwrap_or_else(|_| at.unix_timestamp().to_string())
}

/// Builds `name (conflict YYYY-MM-DD HHMMSS).ext`.
pub fn conflict_copy_name(original: &str, at: OffsetDateTime) -> String {
    let (stem, extension) = split_extension(original);
    let stem = sanitize_component(stem);
    let extension = extension
        .map(sanitize_component)
        .filter(|value| !value.is_empty())
        .map(|value| truncate_utf8(&value, 64));
    let suffix = format!(" (conflict {})", conflict_timestamp(at));
    let extension_len = extension
        .as_ref()
        .map(|value| value.len() + 1)
        .unwrap_or_default();
    let max_stem_len = 255_usize.saturating_sub(suffix.len() + extension_len);
    let stem = truncate_utf8(&stem, max_stem_len.max(1));
    match extension {
        Some(extension) => format!("{stem}{suffix}.{extension}"),
        None => format!("{stem}{suffix}"),
    }
}

/// Returns a conflict name that is not in `existing`.
///
/// Collisions add ` (2)`, ` (3)`, … before the extension. Comparison is
/// case-insensitive so the result is also collision-free on Windows.
pub fn conflict_copy_name_unique<I, S>(original: &str, at: OffsetDateTime, existing: I) -> String
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let existing: HashSet<String> = existing
        .into_iter()
        .map(|value| value.as_ref().to_lowercase())
        .collect();
    let base = conflict_copy_name(original, at);
    if !existing.contains(&base.to_lowercase()) {
        return base;
    }

    let (stem, extension) = split_extension(&base);
    let mut counter = 2_u64;
    loop {
        let candidate = match extension {
            Some(extension) => format!("{stem} ({counter}).{extension}"),
            None => format!("{stem} ({counter})"),
        };
        if !existing.contains(&candidate.to_lowercase()) {
            return candidate;
        }
        counter = counter.saturating_add(1);
        if counter == u64::MAX {
            return candidate;
        }
    }
}

fn split_extension(name: &str) -> (&str, Option<&str>) {
    match name.rfind('.') {
        Some(index) if index > 0 && index + 1 < name.len() => {
            (&name[..index], Some(&name[index + 1..]))
        }
        _ => (name, None),
    }
}

fn sanitize_component(value: &str) -> String {
    let mut sanitized = String::with_capacity(value.len());
    for character in value.chars() {
        if character.is_control()
            || matches!(
                character,
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
            )
        {
            sanitized.push('_');
        } else {
            sanitized.push(character);
        }
    }
    let sanitized = sanitized.trim_end_matches([' ', '.']).to_owned();
    if sanitized.is_empty() {
        return "file".to_owned();
    }
    if is_windows_reserved(&sanitized) {
        return format!("_{sanitized}");
    }
    sanitized
}

fn is_windows_reserved(value: &str) -> bool {
    let upper = value.to_ascii_uppercase();
    matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || upper
            .strip_prefix("COM")
            .or_else(|| upper.strip_prefix("LPT"))
            .is_some_and(|suffix| suffix.len() == 1 && matches!(suffix.as_bytes()[0], b'1'..=b'9'))
}

fn truncate_utf8(value: &str, max_bytes: usize) -> String {
    if value.len() <= max_bytes {
        return value.to_owned();
    }
    let mut end = max_bytes;
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    value[..end].to_owned()
}

/// A deletion record kept after a local or remote file disappears.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tombstone {
    /// Relative path represented by the tombstone.
    pub path: String,
    /// Remote file id, when it was known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
    /// Deletion time in Unix milliseconds.
    pub deleted_at_ms: i64,
}

impl Tombstone {
    /// Creates a tombstone.
    pub fn new(path: impl Into<String>, remote_id: Option<String>, deleted_at_ms: i64) -> Self {
        Self {
            path: path.into(),
            remote_id,
            deleted_at_ms,
        }
    }

    /// Returns whether the tombstone is older than `retention_ms`.
    pub fn is_expired(&self, now_ms: i64, retention_ms: i64) -> bool {
        now_ms.saturating_sub(self.deleted_at_ms) >= retention_ms
    }
}

/// Ordered in-memory tombstone table.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Tombstones {
    entries: BTreeMap<String, Tombstone>,
}

impl Tombstones {
    /// Creates an empty table.
    pub fn new() -> Self {
        Self::default()
    }

    /// Inserts or replaces the tombstone for its path.
    pub fn insert(&mut self, tombstone: Tombstone) -> Option<Tombstone> {
        self.entries.insert(tombstone.path.clone(), tombstone)
    }

    /// Borrows the tombstone for a path.
    pub fn get(&self, path: &str) -> Option<&Tombstone> {
        self.entries.get(path)
    }

    /// Removes and returns the tombstone for a path.
    pub fn remove(&mut self, path: &str) -> Option<Tombstone> {
        self.entries.remove(path)
    }

    /// Number of retained tombstones.
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// Whether no tombstones are retained.
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Iterates in deterministic path order.
    pub fn iter(&self) -> impl Iterator<Item = (&String, &Tombstone)> {
        self.entries.iter()
    }

    /// Drops tombstones at or beyond the retention age and returns the count.
    pub fn prune(&mut self, now_ms: i64, retention_ms: i64) -> usize {
        let before = self.entries.len();
        self.entries
            .retain(|_, tombstone| !tombstone.is_expired(now_ms, retention_ms));
        before - self.entries.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at() -> OffsetDateTime {
        time::macros::datetime!(2026-12-09 12:34:56 UTC)
    }

    #[test]
    fn unchanged_when_both_sides_match_base() {
        let base = BaseState::new("h1");
        assert_eq!(
            decide(
                LocalState::present("h1", 1),
                RemoteState::present("h1", 2),
                Some(base)
            ),
            Decision::Noop
        );
    }

    #[test]
    fn identical_when_both_changed_to_same_content() {
        let base = BaseState::new("old");
        assert_eq!(
            decide(
                LocalState::present("new", 1),
                RemoteState::present("new", 2),
                Some(base)
            ),
            Decision::Identical
        );
    }

    #[test]
    fn only_local_changed_uploads() {
        let base = BaseState::new("old");
        assert_eq!(
            decide(
                LocalState::present("new", 1),
                RemoteState::present("old", 2),
                Some(base)
            ),
            Decision::Upload
        );
    }

    #[test]
    fn only_remote_changed_downloads() {
        let base = BaseState::new("old");
        assert_eq!(
            decide(
                LocalState::present("old", 1),
                RemoteState::present("new", 2),
                Some(base)
            ),
            Decision::Download
        );
    }

    #[test]
    fn both_changed_differently_conflicts_keep_both() {
        let base = BaseState::new("old");
        assert_eq!(
            decide(
                LocalState::present("local", 1),
                RemoteState::present("remote", 2),
                Some(base)
            ),
            Decision::ConflictKeepBoth(ConflictKind::BothModified)
        );
    }

    #[test]
    fn independently_created_different_files_conflict() {
        assert_eq!(
            decide(
                LocalState::present("local", 1),
                RemoteState::present("remote", 2),
                None
            ),
            Decision::ConflictKeepBoth(ConflictKind::BothCreatedDifferent)
        );
        assert_eq!(
            decide(
                LocalState::present("same", 1),
                RemoteState::present("same", 2),
                None
            ),
            Decision::Identical
        );
    }

    #[test]
    fn local_only_and_remote_only_upload_or_download() {
        assert_eq!(
            decide(LocalState::present("h", 1), RemoteState::missing(), None),
            Decision::Upload
        );
        assert_eq!(
            decide(LocalState::missing(), RemoteState::present("h", 1), None),
            Decision::Download
        );
        assert_eq!(
            decide(LocalState::missing(), RemoteState::missing(), None),
            Decision::Noop
        );
        assert_eq!(
            decide(
                LocalState::missing(),
                RemoteState::missing(),
                Some(BaseState::new("h"))
            ),
            Decision::DropBase
        );
    }

    #[test]
    fn deletion_propagates_only_when_survivor_is_unchanged() {
        let base = BaseState::new("h");
        assert_eq!(
            decide(
                LocalState::missing(),
                RemoteState::present("h", 2),
                Some(base.clone())
            ),
            Decision::DeleteRemote
        );
        assert_eq!(
            decide(
                LocalState::present("h", 1),
                RemoteState::missing(),
                Some(base)
            ),
            Decision::DeleteLocal
        );
    }

    #[test]
    fn changed_survivors_are_never_deleted() {
        let base = BaseState::new("old");
        assert_eq!(
            decide(
                LocalState::missing(),
                RemoteState::present("new", 2),
                Some(base.clone())
            ),
            Decision::RestoreLocal
        );
        assert_eq!(
            decide(
                LocalState::present("new", 1),
                RemoteState::missing(),
                Some(base)
            ),
            Decision::ConflictKeepBoth(ConflictKind::RemoteDeletedLocalModified)
        );
    }

    #[test]
    fn trashed_remote_is_treated_as_deleted() {
        let base = BaseState::new("h");
        assert_eq!(
            decide(
                LocalState::present("h", 1),
                RemoteState::trashed(2),
                Some(base)
            ),
            Decision::DeleteLocal
        );
        assert_eq!(
            decide(
                LocalState::present("new", 1),
                RemoteState::trashed(2),
                Some(BaseState::new("old"))
            ),
            Decision::ConflictKeepBoth(ConflictKind::RemoteDeletedLocalModified)
        );
    }

    #[test]
    fn unknown_hashes_use_timestamps_for_base_matching() {
        let base = BaseState {
            content_hash: None,
            local_modified_ms: Some(10),
            remote_modified_ms: Some(20),
        };
        assert_eq!(
            decide(
                LocalState::present_unknown(10),
                RemoteState::present_unknown(20),
                Some(base.clone())
            ),
            Decision::Noop
        );
        assert_eq!(
            decide(
                LocalState::present_unknown(11),
                RemoteState::present_unknown(20),
                Some(base.clone())
            ),
            Decision::Upload
        );
        assert_eq!(
            decide(
                LocalState::present_unknown(10),
                RemoteState::present_unknown(21),
                Some(base)
            ),
            Decision::Download
        );
    }

    #[test]
    fn selection_defaults_to_nothing_and_all_selects_everything() {
        assert!(!SyncSelection::default().is_selected("notes/a.md"));
        let all = SyncSelection::all();
        assert!(all.is_selected("notes/a.md"));
        assert!(all.is_selected("a.md"));
        assert!(!all.is_selected("../escape.md"));
        assert!(!all.is_selected("/absolute.md"));
    }

    #[test]
    fn selection_roots_are_component_aware() {
        let selection = SyncSelection::new(["Notes"]);
        assert!(selection.is_selected("Notes/a.md"));
        assert!(selection.is_selected("Notes/sub/a.md"));
        assert!(!selection.is_selected("Notes2/a.md"));
        assert!(!selection.is_selected("Other/a.md"));
        assert!(selection.is_selected("Notes\\sub\\a.md"));
    }

    #[test]
    fn selection_includes_excludes_and_precedence() {
        let selection = SyncSelection::new(["Notes"])
            .with_include(["**/*.md", "Notes/attachments/**"])
            .with_exclude(["**/private/**", "**/*.tmp"]);

        assert!(selection.is_selected("Notes/a.md"));
        assert!(selection.is_selected("Notes/sub/a.md"));
        assert!(selection.is_selected("Notes/attachments/image.png"));
        assert!(!selection.is_selected("Notes/a.txt"));
        assert!(!selection.is_selected("Notes/private/a.md"));
        assert!(!selection.is_selected("Notes/a.tmp"));
        assert!(!selection.is_selected("Other/a.md"));

        let roots_only = SyncSelection::new(["Notes"]).with_exclude(["Notes/secret/**"]);
        assert!(roots_only.is_selected("Notes/a.md"));
        assert!(!roots_only.is_selected("Notes/secret/a.md"));
    }

    #[test]
    fn path_normalization_rejects_traversal() {
        assert_eq!(
            normalize_relative_path("./a//b/./c"),
            Some("a/b/c".to_owned())
        );
        assert_eq!(normalize_relative_path("a\\b"), Some("a/b".to_owned()));
        assert_eq!(normalize_relative_path(""), Some(String::new()));
        assert_eq!(normalize_relative_path("../a"), None);
        assert_eq!(normalize_relative_path("a/../b"), None);
        assert_eq!(normalize_relative_path("/a"), None);
        assert_eq!(normalize_relative_path("a\0b"), None);
        assert_eq!(normalize_relative_path("../../escape"), None);
        assert_eq!(normalize_relative_path("C:/Windows/System32"), None);
        assert_eq!(normalize_relative_path("notes/file:stream"), None);
        assert_eq!(normalize_relative_path("notes/trailing."), None);
        assert_eq!(normalize_relative_path("notes/trailing "), None);
        assert_eq!(normalize_relative_path("notes/CON"), None);
        assert_eq!(normalize_relative_path("notes/lpt9.md"), None);
        assert_eq!(normalize_relative_path("notes/control\u{7f}.md"), None);
    }

    #[test]
    fn conflict_names_use_portable_timestamp_and_extension() {
        assert_eq!(
            conflict_copy_name("note.md", at()),
            "note (conflict 2026-12-09 123456).md"
        );
        assert_eq!(
            conflict_copy_name("archive.tar.gz", at()),
            "archive.tar (conflict 2026-12-09 123456).gz"
        );
        assert_eq!(
            conflict_copy_name(".env", at()),
            ".env (conflict 2026-12-09 123456)"
        );
        assert_eq!(
            conflict_copy_name("noext", at()),
            "noext (conflict 2026-12-09 123456)"
        );
    }

    #[test]
    fn conflict_names_are_safe_on_windows_and_unix() {
        let name = conflict_copy_name("bad:name?.txt", at());
        assert_eq!(name, "bad_name_ (conflict 2026-12-09 123456).txt");
        assert!(!name.contains(':'));
        assert!(!name.contains('?'));
        assert!(!name.contains('/'));
        assert!(!name.contains('\\'));

        assert_eq!(
            conflict_copy_name("CON", at()),
            "_CON (conflict 2026-12-09 123456)"
        );
        assert_eq!(
            conflict_copy_name("lpt9.md", at()),
            "_lpt9 (conflict 2026-12-09 123456).md"
        );
        assert_eq!(
            conflict_copy_name("trailing...", at()),
            "trailing (conflict 2026-12-09 123456)"
        );
    }

    #[test]
    fn conflict_names_are_unique_against_existing_names() {
        let base = conflict_copy_name("note.md", at());
        let unique = conflict_copy_name_unique("note.md", at(), [base.clone()]);
        assert_eq!(unique, "note (conflict 2026-12-09 123456) (2).md");

        let unique = conflict_copy_name_unique(
            "note.md",
            at(),
            [
                base.clone(),
                "note (conflict 2026-12-09 123456) (2).md".to_owned(),
            ],
        );
        assert_eq!(unique, "note (conflict 2026-12-09 123456) (3).md");

        let case_conflict = conflict_copy_name_unique("note.md", at(), [base.to_uppercase()]);
        assert_eq!(case_conflict, "note (conflict 2026-12-09 123456) (2).md");
    }

    #[test]
    fn conflict_name_stays_within_common_filename_limit() {
        let original = format!("{}.md", "x".repeat(400));
        let name = conflict_copy_name(&original, at());
        assert!(name.len() <= 255);
        assert!(name.ends_with(".md"));

        let long_extension = format!("file.{}", "x".repeat(400));
        let name = conflict_copy_name(&long_extension, at());
        assert!(name.len() <= 255);
        assert!(name.contains(" (conflict 2026-12-09 123456)."));
    }

    #[test]
    fn tombstones_are_ordered_pruned_and_serializable() {
        let mut tombstones = Tombstones::new();
        tombstones.insert(Tombstone::new("b.md", Some("id-b".to_owned()), 100));
        tombstones.insert(Tombstone::new("a.md", None, 200));
        assert_eq!(tombstones.len(), 2);
        assert_eq!(
            tombstones
                .iter()
                .map(|(path, _)| path.as_str())
                .collect::<Vec<_>>(),
            ["a.md", "b.md"]
        );
        assert_eq!(tombstones.prune(500, 350), 1);
        assert!(tombstones.get("b.md").is_none());
        assert!(tombstones.get("a.md").is_some());

        let json = serde_json::to_string(&tombstones).unwrap();
        let decoded: Tombstones = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, tombstones);
        assert_eq!(tombstones.remove("a.md").unwrap().path, "a.md");
        assert!(tombstones.is_empty());
    }
}

//! TDD Red tests for SourisBoard Phase 3 backend features.
//!
//! Expected public API (implementation hand-off contract):
//!
//! ```ignore
//! // crates/souris-core/src/index.rs
//! impl VaultIndex {
//!     /// Toggles a vault-relative path in the per-vault favorites table.
//!     /// Returns `true` when the path is now favorited, `false` when it was
//!     /// removed. Favorites live in the index SQLite file, never in the vault.
//!     pub fn toggle_favorite(&mut self, relative_path: &str) -> Result<bool, IndexError>;
//!
//!     /// Returns favorited vault-relative paths in deterministic (sorted) order.
//!     pub fn list_favorites(&self) -> Result<Vec<String>, IndexError>;
//!
//!     /// Returns notes carrying `tag` (body `#tag` or frontmatter `tags:`),
//!     /// matched case-insensitively, ordered deterministically by path.
//!     pub fn list_notes_by_tag(&self, tag: &str) -> Result<Vec<NoteSummary>, IndexError>;
//!
//!     /// Re-points an already indexed note from `old_path` to `new_path`.
//!     /// Moves tags/aliases/headings/links/favorites, refreshes FTS5 and
//!     /// link resolution, and recomputes the stored title from `parsed`.
//!     pub fn rename_note(
//!         &mut self,
//!         old_path: &str,
//!         new_path: &str,
//!         parsed: impl Borrow<ParsedNote>,
//!         hash: &str,
//!         mtime: i64,
//!     ) -> Result<(), IndexError>;
//!
//!     /// Incremental file-watcher helper. Indexes/updates `relative_path` when
//!     /// it exists below `vault_root`, or removes it when missing. Returns
//!     /// `true` when the note is indexed afterwards, `false` when removed.
//!     pub fn sync_note_path(
//!         &mut self,
//!         vault_root: impl AsRef<Path>,
//!         relative_path: &str,
//!     ) -> Result<bool, IndexError>;
//! }
//!
//! // crates/souris-core/src/notes.rs
//! impl NoteService {
//!     /// Creates `notes/<folder>` (or `notes/` for `None`) safely. Returns the
//!     /// normalized vault-relative directory path.
//!     pub fn create_folder(&self, folder: Option<&str>) -> Result<String, NoteError>;
//!
//!     /// Atomically moves a note. Rejects traversal, non-`.md` targets, missing
//!     /// sources, and existing targets. Refreshes title/hash/mtime.
//!     pub fn rename_note(&self, old_path: &str, new_path: &str) -> Result<NoteFile, NoteError>;
//! }
//!
//! // crates/souris-core/src/documents.rs
//! impl FileDocumentService {
//!     /// Atomically moves a drawing/canvas document inside the service
//!     /// directory. Validates kind extension, traversal, and overwrite safety.
//!     pub fn rename_document(
//!         &self,
//!         old_path: &str,
//!         new_path: &str,
//!     ) -> Result<FileDocument, DocumentError>;
//! }
//!
//! // crates/souris-core/src/notes.rs
//! impl NoteService {
//!     /// Lists every vault-relative note folder, including empty ones.
//!     pub fn list_folders(&self) -> Result<Vec<String>, NoteError>;
//!
//!     /// Atomically moves a folder subtree, returning moved note paths as
//!     /// `(old_path, new_path)` pairs. Rejects traversal and overwrites.
//!     pub fn rename_folder(
//!         &self,
//!         old_folder: &str,
//!         new_folder: &str,
//!     ) -> Result<Vec<(String, String)>, NoteError>;
//!
//!     /// Moves an entire note folder below `.trash/<timestamp>/`.
//!     /// Rejects deleting the `notes` root and escaping paths.
//!     pub fn delete_folder(&self, folder: &str) -> Result<(), NoteError>;
//! }
//!
//! // crates/souris-core/src/index.rs
//! impl VaultIndex {
//!     /// Re-points every indexed note, link, tag, heading, alias, and favorite
//!     /// that lives below `old_folder` to the matching path below `new_folder`.
//!     pub fn rename_folder_prefix(
//!         &mut self,
//!         old_folder: &str,
//!         new_folder: &str,
//!     ) -> Result<(), IndexError>;
//! }
//!
//! // crates/souris-core/src/markdown.rs
//! pub struct NoteOutlineItem {
//!     pub level: u8,
//!     pub text: String,
//! }
//!
//! pub struct NoteAnalysis {
//!     pub outline: Vec<NoteOutlineItem>,
//!     pub word_count: usize,
//!     pub drawing_references: Vec<String>,
//! }
//!
//! /// Analyzes a Markdown note in one pass, ignoring fenced code blocks for
//! /// headings and word counting.
//! pub fn analyze_note(markdown: &str) -> NoteAnalysis;
//! ```

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use souris_core::documents::{DocumentKind, FileDocumentService};
use souris_core::notes::NoteService;
use souris_core::{
    hash_content, hash_note_bytes, parse_note, NoteSummary, VaultIndex,
};
use tempfile::tempdir;

fn note_service() -> (tempfile::TempDir, NoteService) {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    let service = NoteService::new(dir.path()).unwrap();
    (dir, service)
}

fn drawing_service() -> (tempfile::TempDir, FileDocumentService) {
    let dir = tempdir().unwrap();
    let service = FileDocumentService::for_kind(dir.path(), DocumentKind::Drawing).unwrap();
    (dir, service)
}

fn canvas_service() -> (tempfile::TempDir, FileDocumentService) {
    let dir = tempdir().unwrap();
    let service = FileDocumentService::for_kind(dir.path(), DocumentKind::Canvas).unwrap();
    (dir, service)
}

/// Captures every file below `root` with its mtime and exact bytes so a test
/// can prove that an operation did not touch the vault.
fn snapshot(root: &Path) -> BTreeMap<PathBuf, (i64, Vec<u8>)> {
    fn walk(base: &Path, current: &Path, out: &mut BTreeMap<PathBuf, (i64, Vec<u8>)>) {
        for entry in fs::read_dir(current).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            let file_type = entry.file_type().unwrap();
            if file_type.is_dir() {
                walk(base, &path, out);
            } else if file_type.is_file() {
                let relative = path.strip_prefix(base).unwrap().to_path_buf();
                let mtime = fs::metadata(&path)
                    .unwrap()
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map(|duration| duration.as_millis() as i64)
                    .unwrap_or(0);
                out.insert(relative, (mtime, fs::read(&path).unwrap()));
            }
        }
    }

    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}

fn paths(notes: &[NoteSummary]) -> Vec<&str> {
    notes.iter().map(|note| note.path.as_str()).collect()
}

// ---------------------------------------------------------------------------
// 1. Per-vault favorites stored in the index SQLite database (outside vault)
// ---------------------------------------------------------------------------

#[test]
fn toggle_favorite_flips_state_and_reports_it() {
    let mut index = VaultIndex::open_in_memory().unwrap();

    assert!(index.toggle_favorite("notes/a.md").unwrap());
    assert!(index.toggle_favorite("notes/b.md").unwrap());
    assert!(!index.toggle_favorite("notes/a.md").unwrap());

    assert_eq!(
        index.list_favorites().unwrap(),
        vec!["notes/b.md".to_owned()]
    );
}

#[test]
fn list_favorites_is_sorted_and_deduplicated() {
    let mut index = VaultIndex::open_in_memory().unwrap();

    assert!(index.list_favorites().unwrap().is_empty());
    for path in [
        "notes/zeta.md",
        "notes/alpha.md",
        "notes/middle.md",
        "notes/zeta.md",
    ] {
        index.toggle_favorite(path).unwrap();
    }
    // Toggling the same path twice removes it, so re-add zeta for ordering.
    index.toggle_favorite("notes/zeta.md").unwrap();

    assert_eq!(
        index.list_favorites().unwrap(),
        vec![
            "notes/alpha.md".to_owned(),
            "notes/middle.md".to_owned(),
            "notes/zeta.md".to_owned(),
        ]
    );
}

#[test]
fn favorites_live_outside_the_vault_and_never_touch_vault_files() {
    let vault = tempdir().unwrap();
    fs::create_dir_all(vault.path().join("notes/nested")).unwrap();
    fs::write(vault.path().join("notes/a.md"), "# Alpha\n").unwrap();
    fs::write(vault.path().join("notes/nested/b.md"), "# Beta\n").unwrap();

    let before = snapshot(vault.path());

    let index_dir = tempdir().unwrap();
    let db_path = index_dir.path().join("vault-index.sqlite3");
    assert!(!db_path.starts_with(vault.path()));

    {
        let mut index = VaultIndex::open_at(&db_path).unwrap();
        index.rebuild(vault.path()).unwrap();
        assert!(index.toggle_favorite("notes/a.md").unwrap());
        assert!(index.toggle_favorite("notes/nested/b.md").unwrap());

        // Favorites are user state and must survive a full rebuild.
        index.rebuild(vault.path()).unwrap();
        assert_eq!(
            index.list_favorites().unwrap(),
            vec!["notes/a.md".to_owned(), "notes/nested/b.md".to_owned()]
        );
    }

    let after = snapshot(vault.path());
    assert_eq!(before, after, "favorites must not modify the vault");

    // Re-opening the same per-vault index keeps favorites.
    let index = VaultIndex::open_at(&db_path).unwrap();
    assert_eq!(
        index.list_favorites().unwrap(),
        vec!["notes/a.md".to_owned(), "notes/nested/b.md".to_owned()]
    );
}

// ---------------------------------------------------------------------------
// 2. Notes by tag (body #tag + frontmatter tags, case-insensitive/normalized)
// ---------------------------------------------------------------------------

#[test]
fn list_notes_by_tag_matches_body_and_frontmatter_case_insensitively() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    let body = "# Body Note\n\nLearning #rust today.\n";
    let frontmatter = "---\ntags: [Rust, sqlite]\n---\n# Front Note\n";
    fs::write(dir.path().join("notes/body.md"), body).unwrap();
    fs::write(dir.path().join("notes/front.md"), frontmatter).unwrap();
    fs::write(dir.path().join("notes/other.md"), "# Other\n\n#go only\n").unwrap();

    let mut index = VaultIndex::open_in_memory().unwrap();
    index.rebuild(dir.path()).unwrap();

    let hits = index.list_notes_by_tag("rust").unwrap();
    assert_eq!(paths(&hits), vec!["notes/body.md", "notes/front.md"]);
    assert_eq!(hits[0].title, "Body Note");
    assert_eq!(hits[1].title, "Front Note");
    assert_eq!(hits[0].hash, hash_note_bytes(body.as_bytes()));
    assert_eq!(hits[1].hash, hash_note_bytes(frontmatter.as_bytes()));

    // Case-insensitive and tolerant of a leading '#'.
    assert_eq!(index.list_notes_by_tag("Rust").unwrap().len(), 2);
    assert_eq!(index.list_notes_by_tag("#rust").unwrap().len(), 2);
    assert_eq!(index.list_notes_by_tag("rust-lang").unwrap().len(), 0);
    assert!(index.list_notes_by_tag("missing").unwrap().is_empty());
}

#[test]
fn list_notes_by_tag_returns_deterministic_path_order() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    fs::write(dir.path().join("notes/zeta.md"), "# Zeta\n\n#shared\n").unwrap();
    fs::write(dir.path().join("notes/alpha.md"), "# Alpha\n\n#shared\n").unwrap();
    fs::write(dir.path().join("notes/middle.md"), "# Middle\n\n#shared\n").unwrap();

    let mut index = VaultIndex::open_in_memory().unwrap();
    index.rebuild(dir.path()).unwrap();

    assert_eq!(
        paths(&index.list_notes_by_tag("shared").unwrap()),
        vec!["notes/alpha.md", "notes/middle.md", "notes/zeta.md"]
    );
}

// ---------------------------------------------------------------------------
// 3a. NoteService folder creation
// ---------------------------------------------------------------------------

#[test]
fn create_folder_creates_notes_relative_directories_safely() {
    let (dir, service) = note_service();

    let created = service.create_folder(Some("projects/2026")).unwrap();

    assert_eq!(created, "notes/projects/2026");
    assert!(dir.path().join("notes/projects/2026").is_dir());

    assert_eq!(service.create_folder(None).unwrap(), "notes");
    assert!(dir.path().join("notes").is_dir());

    // Creating an existing folder is idempotent.
    assert_eq!(
        service.create_folder(Some("projects/2026")).unwrap(),
        "notes/projects/2026"
    );
}

#[test]
fn create_folder_rejects_traversal_absolute_and_escaping_paths() {
    let (dir, service) = note_service();

    for folder in [
        "../escape",
        "projects/../../escape",
        "/absolute",
        "C:\\escape",
        "projects/../escape",
    ] {
        let error = service.create_folder(Some(folder)).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "folder: {folder}");
    }

    assert!(!dir.path().join("../escape").exists());
    assert!(!dir.path().join("escape").exists());

    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;

        let outside = tempdir().unwrap();
        symlink(outside.path(), dir.path().join("notes/outside")).unwrap();

        let error = service
            .create_folder(Some("outside/nested"))
            .unwrap_err();
        assert_eq!(error.code(), "invalid_name");
        assert!(!outside.path().join("nested").exists());
    }
}

// ---------------------------------------------------------------------------
// 3b. NoteService atomic rename
// ---------------------------------------------------------------------------

#[test]
fn rename_note_moves_the_file_and_refreshes_metadata() {
    let (dir, service) = note_service();
    let before = service
        .save_note("notes/old-name.md", "body only\n", None)
        .unwrap();
    let notes = service.list_notes().unwrap();
    let old = notes
        .iter()
        .find(|note| note.path == "notes/old-name.md")
        .expect("old note must be listed");
    assert_eq!(old.title, "old-name");

    let renamed = service
        .rename_note("notes/old-name.md", "notes/archive/new-name.md")
        .unwrap();

    assert_eq!(renamed.path, "notes/archive/new-name.md");
    assert_eq!(renamed.content, "body only\n");
    assert_eq!(renamed.hash, hash_content("body only\n"));
    assert!(renamed.mtime >= before.mtime);

    assert!(!dir.path().join("notes/old-name.md").exists());
    assert_eq!(
        fs::read_to_string(dir.path().join("notes/archive/new-name.md")).unwrap(),
        "body only\n"
    );
    let notes = service.list_notes().unwrap();
    let new = notes
        .iter()
        .find(|note| note.path == "notes/archive/new-name.md")
        .expect("renamed note must be listed");
    assert_eq!(new.title, "new-name");
}

#[test]
fn rename_note_rejects_overwrites_traversal_and_invalid_extensions() {
    let (dir, service) = note_service();
    service
        .save_note("notes/source.md", "# Source\n", None)
        .unwrap();
    service
        .save_note("notes/target.md", "# Target\n", None)
        .unwrap();

    // Existing target must not be overwritten.
    assert!(service
        .rename_note("notes/source.md", "notes/target.md")
        .is_err());
    assert_eq!(
        service.read_note("notes/source.md").unwrap().content,
        "# Source\n"
    );
    assert_eq!(
        service.read_note("notes/target.md").unwrap().content,
        "# Target\n"
    );

    for (old_path, new_path) in [
        ("notes/source.md", "../escape.md"),
        ("notes/source.md", "/absolute.md"),
        ("notes/source.md", "C:\\escape.md"),
        ("notes/source.md", "notes/renamed.txt"),
    ] {
        let error = service.rename_note(old_path, new_path).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "{old_path} -> {new_path}");
    }
    assert!(!dir.path().join("escape.md").exists());

    assert_eq!(
        service
            .rename_note("notes/missing.md", "notes/new.md")
            .unwrap_err()
            .code(),
        "path_not_found"
    );
}

// ---------------------------------------------------------------------------
// 3c. VaultIndex rename: FTS5 + backlinks + favorites
// ---------------------------------------------------------------------------

#[test]
fn index_rename_note_updates_search_backlinks_tags_and_favorites() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    fs::write(
        dir.path().join("notes/a.md"),
        "# A\n\nSee [[B]] for details.\n",
    )
    .unwrap();
    fs::write(
        dir.path().join("notes/b.md"),
        "# B\n\nunique old body\n\n#rust\n",
    )
    .unwrap();

    let mut index = VaultIndex::open_in_memory().unwrap();
    index.rebuild(dir.path()).unwrap();
    assert_eq!(index.backlinks("notes/b.md").unwrap().len(), 1);
    assert!(index.toggle_favorite("notes/b.md").unwrap());

    let service = NoteService::new(dir.path()).unwrap();
    let renamed = service
        .rename_note("notes/b.md", "notes/archive/renamed.md")
        .unwrap();
    let parsed = parse_note("renamed", &renamed.content);

    index
        .rename_note(
            "notes/b.md",
            "notes/archive/renamed.md",
            &parsed,
            &renamed.hash,
            renamed.mtime,
        )
        .unwrap();

    // FTS5 points at the new path only.
    let hits = index.search("unique", 10).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "notes/archive/renamed.md");

    // The old graph node is gone and the new one exists.
    let node_paths: Vec<_> = index
        .graph()
        .unwrap()
        .nodes
        .into_iter()
        .map(|node| node.path)
        .collect();
    assert!(node_paths.contains(&"notes/archive/renamed.md".to_owned()));
    assert!(!node_paths.contains(&"notes/b.md".to_owned()));

    // Backlinks and outgoing links resolve to the new path.
    let backlinks = index.backlinks("notes/archive/renamed.md").unwrap();
    assert_eq!(backlinks.len(), 1);
    assert_eq!(backlinks[0].path, "notes/a.md");
    assert_eq!(
        index.outgoing_links("notes/a.md").unwrap()[0].target_path,
        Some("notes/archive/renamed.md".to_owned())
    );

    // Tags move with the note.
    assert_eq!(
        paths(&index.list_notes_by_tag("rust").unwrap()),
        vec!["notes/archive/renamed.md"]
    );

    // Favorite status is preserved on the new path and removed from the old.
    assert_eq!(
        index.list_favorites().unwrap(),
        vec!["notes/archive/renamed.md".to_owned()]
    );
}

// ---------------------------------------------------------------------------
// 3d. FileDocumentService atomic rename (drawings and canvases)
// ---------------------------------------------------------------------------

#[test]
fn rename_document_moves_drawings_inside_the_service_directory() {
    let (dir, service) = drawing_service();
    let created = service.create_document("Board").unwrap();

    let renamed = service
        .rename_document(&created.path, "drawings/archive/final-board.excalidraw")
        .unwrap();

    assert_eq!(renamed.path, "drawings/archive/final-board.excalidraw");
    assert_eq!(renamed.title, "final-board");
    assert_eq!(renamed.content, created.content);
    assert_eq!(renamed.hash, created.hash);
    assert!(renamed.mtime >= created.mtime);

    assert!(!dir.path().join(&created.path).exists());
    assert_eq!(
        fs::read_to_string(dir.path().join(&renamed.path)).unwrap(),
        created.content
    );
}

#[test]
fn rename_document_supports_the_full_canvas_suffix() {
    let (dir, service) = canvas_service();
    let created = service.create_document("Flow").unwrap();
    assert_eq!(created.path, "canvases/flow.canvas.json");

    let renamed = service
        .rename_document("canvases/flow.canvas.json", "canvases/sub/renamed.canvas.json")
        .unwrap();

    assert_eq!(renamed.path, "canvases/sub/renamed.canvas.json");
    assert_eq!(renamed.title, "renamed");
    assert_eq!(renamed.content, created.content);
    assert!(!dir.path().join(&created.path).exists());
    assert!(dir.path().join(&renamed.path).is_file());
}

#[test]
fn rename_document_rejects_unsafe_paths_extensions_and_overwrites() {
    let (dir, service) = drawing_service();
    let first = service.create_document("First").unwrap();
    let second = service.create_document("Second").unwrap();

    // Existing target must not be overwritten.
    assert!(service
        .rename_document(&first.path, &second.path)
        .is_err());
    assert_eq!(
        service.read_document(&first.path).unwrap().content,
        first.content
    );
    assert_eq!(
        service.read_document(&second.path).unwrap().content,
        second.content
    );

    for new_path in [
        "../escape.excalidraw",
        "/absolute.excalidraw",
        "drawings/../escape.excalidraw",
        "drawings/other.canvas.json",
        "canvases/other.excalidraw",
        "drawings/other.json",
    ] {
        let error = service
            .rename_document(&first.path, new_path)
            .unwrap_err();
        assert_eq!(error.code(), "invalid_name", "target: {new_path}");
    }
    assert!(!dir.path().join("escape.excalidraw").exists());

    assert_eq!(
        service
            .rename_document("drawings/missing.excalidraw", "drawings/new.excalidraw")
            .unwrap_err()
            .code(),
        "path_not_found"
    );
}

// ---------------------------------------------------------------------------
// 4. Incremental reindexing for external file changes (file watcher helper)
// ---------------------------------------------------------------------------

#[test]
fn sync_note_path_handles_created_modified_and_deleted_notes() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    let mut index = VaultIndex::open_in_memory().unwrap();

    let note_path = dir.path().join("notes/a.md");

    // Created on disk, then synced.
    fs::write(&note_path, "# Alpha\n\nfirst word\n").unwrap();
    assert!(index.sync_note_path(dir.path(), "notes/a.md").unwrap());
    let hits = index.search("first", 10).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "notes/a.md");
    assert_eq!(hits[0].title, "Alpha");

    // Modified on disk, then synced.
    fs::write(&note_path, "# Alpha\n\nsecond word\n").unwrap();
    assert!(index.sync_note_path(dir.path(), "notes/a.md").unwrap());
    assert!(index.search("first", 10).unwrap().is_empty());
    assert_eq!(index.search("second", 10).unwrap()[0].path, "notes/a.md");
    assert_eq!(index.graph().unwrap().nodes.len(), 1);

    // Deleted on disk, then synced. Returns false and cleans FTS5.
    fs::remove_file(&note_path).unwrap();
    assert!(!index.sync_note_path(dir.path(), "notes/a.md").unwrap());
    assert!(index.search("second", 10).unwrap().is_empty());
    assert!(index.graph().unwrap().nodes.is_empty());

    // Syncing a path that never existed is a clean no-op.
    assert!(!index.sync_note_path(dir.path(), "notes/missing.md").unwrap());
}

#[test]
fn sync_note_path_resolves_incoming_links_after_deletion() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    fs::write(dir.path().join("notes/a.md"), "[[Beta]]\n").unwrap();
    fs::write(dir.path().join("notes/b.md"), "# Beta\n").unwrap();

    let mut index = VaultIndex::open_in_memory().unwrap();
    assert!(index.sync_note_path(dir.path(), "notes/a.md").unwrap());
    assert!(index.sync_note_path(dir.path(), "notes/b.md").unwrap());
    assert_eq!(
        index.outgoing_links("notes/a.md").unwrap()[0].target_path,
        Some("notes/b.md".to_owned())
    );

    fs::remove_file(dir.path().join("notes/b.md")).unwrap();
    assert!(!index.sync_note_path(dir.path(), "notes/b.md").unwrap());

    assert_eq!(
        index.outgoing_links("notes/a.md").unwrap()[0].target_path,
        None
    );
    assert!(index.backlinks("notes/b.md").unwrap().is_empty());
}

// ---------------------------------------------------------------------------
// 5. NoteService folder listing (empty folders included, unsafe paths skipped)
// ---------------------------------------------------------------------------

#[test]
fn list_folders_includes_empty_nested_folders_sorted_and_skips_hidden_and_trash() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes/archive")).unwrap();
    fs::create_dir_all(dir.path().join("notes/projects/2026/empty")).unwrap();
    fs::create_dir_all(dir.path().join("notes/zeta")).unwrap();
    fs::create_dir_all(dir.path().join(".hidden/notes/secret")).unwrap();
    fs::create_dir_all(dir.path().join(".trash/20200101T000000.000Z/notes/old")).unwrap();

    let service = NoteService::new(dir.path()).unwrap();

    assert_eq!(
        service.list_folders().unwrap(),
        vec![
            "notes".to_owned(),
            "notes/archive".to_owned(),
            "notes/projects".to_owned(),
            "notes/projects/2026".to_owned(),
            "notes/projects/2026/empty".to_owned(),
            "notes/zeta".to_owned(),
        ]
    );
}

#[cfg(unix)]
#[test]
fn list_folders_does_not_follow_symlinks_that_escape_the_vault() {
    use std::os::unix::fs::symlink;

    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes/real")).unwrap();
    let outside = tempdir().unwrap();
    fs::create_dir_all(outside.path().join("escaped/nested")).unwrap();
    symlink(
        outside.path().join("escaped"),
        dir.path().join("notes/outside-link"),
    )
    .unwrap();

    let service = NoteService::new(dir.path()).unwrap();

    assert_eq!(
        service.list_folders().unwrap(),
        vec!["notes".to_owned(), "notes/real".to_owned()]
    );
}

// ---------------------------------------------------------------------------
// 6. NoteService folder rename (whole subtree, deterministic moved paths)
// ---------------------------------------------------------------------------

#[test]
fn rename_folder_moves_nested_notes_and_reports_old_to_new_paths() {
    let (dir, service) = note_service();
    service
        .save_note("notes/projects/a.md", "# A\n", None)
        .unwrap();
    service
        .save_note("notes/projects/nested/b.md", "# B\n", None)
        .unwrap();
    service
        .save_note("notes/keep.md", "# Keep\n", None)
        .unwrap();

    let moved = service
        .rename_folder("notes/projects", "notes/archive/projects")
        .unwrap();

    assert_eq!(
        moved,
        vec![
            (
                "notes/projects/a.md".to_owned(),
                "notes/archive/projects/a.md".to_owned(),
            ),
            (
                "notes/projects/nested/b.md".to_owned(),
                "notes/archive/projects/nested/b.md".to_owned(),
            ),
        ]
    );
    assert!(!dir.path().join("notes/projects").exists());
    assert_eq!(
        fs::read_to_string(dir.path().join("notes/archive/projects/a.md")).unwrap(),
        "# A\n"
    );
    assert_eq!(
        fs::read_to_string(dir.path().join("notes/archive/projects/nested/b.md")).unwrap(),
        "# B\n"
    );
    assert_eq!(
        fs::read_to_string(dir.path().join("notes/keep.md")).unwrap(),
        "# Keep\n"
    );
}

#[test]
fn rename_folder_rejects_traversal_absolute_and_existing_targets() {
    let (dir, service) = note_service();
    service
        .save_note("notes/projects/source.md", "# Source\n", None)
        .unwrap();
    service
        .save_note("notes/existing/keep.md", "# Keep\n", None)
        .unwrap();

    for (old_folder, new_folder) in [
        ("notes/projects", "../escape"),
        ("notes/projects", "notes/../escape"),
        ("notes/projects", "/absolute"),
        ("notes/projects", "C:\\escape"),
        ("notes/projects", "notes/existing"),
    ] {
        let error = service.rename_folder(old_folder, new_folder).unwrap_err();
        assert_eq!(
            error.code(),
            "invalid_name",
            "folder rename: {old_folder} -> {new_folder}"
        );
    }

    assert_eq!(
        service
            .rename_folder("notes/missing", "notes/new")
            .unwrap_err()
            .code(),
        "path_not_found"
    );
    assert!(dir.path().join("notes/projects/source.md").is_file());
    assert_eq!(
        fs::read_to_string(dir.path().join("notes/existing/keep.md")).unwrap(),
        "# Keep\n"
    );
    assert!(!dir.path().join("escape").exists());
    assert!(!dir.path().join("absolute").exists());
}

// ---------------------------------------------------------------------------
// 7. NoteService folder delete (whole subtree moved to `.trash/<timestamp>`)
// ---------------------------------------------------------------------------

#[test]
fn delete_folder_moves_the_whole_tree_into_trash() {
    let (dir, service) = note_service();
    service
        .save_note("notes/projects/a.md", "# A\n", None)
        .unwrap();
    service
        .save_note("notes/projects/nested/b.md", "# B\n", None)
        .unwrap();
    service
        .save_note("notes/keep.md", "# Keep\n", None)
        .unwrap();

    service.delete_folder("notes/projects").unwrap();

    assert!(!dir.path().join("notes/projects").exists());
    assert_eq!(
        fs::read_to_string(dir.path().join("notes/keep.md")).unwrap(),
        "# Keep\n"
    );

    let trashed: Vec<String> = snapshot(dir.path())
        .into_keys()
        .map(|path| path.to_string_lossy().replace('\\', "/"))
        .collect();
    assert!(
        trashed
            .iter()
            .any(|path| path.starts_with(".trash/") && path.ends_with("/notes/projects/a.md")),
        "trash: {trashed:?}"
    );
    assert!(
        trashed.iter().any(|path| path.starts_with(".trash/")
            && path.ends_with("/notes/projects/nested/b.md")),
        "trash: {trashed:?}"
    );
}

#[test]
fn delete_folder_rejects_the_notes_root_and_escaping_paths() {
    let (dir, service) = note_service();
    service
        .save_note("notes/projects/a.md", "# A\n", None)
        .unwrap();

    for folder in ["notes", "../escape", "notes/../escape", "/absolute"] {
        let error = service.delete_folder(folder).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "folder delete: {folder}");
    }

    assert_eq!(
        service.delete_folder("notes/missing").unwrap_err().code(),
        "path_not_found"
    );
    assert!(dir.path().join("notes/projects/a.md").is_file());
}

// ---------------------------------------------------------------------------
// 8. VaultIndex folder-prefix rename (FTS5, backlinks, tags, favorites)
// ---------------------------------------------------------------------------

#[test]
fn index_rename_folder_prefix_updates_search_backlinks_tags_and_favorites() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes/projects")).unwrap();
    fs::create_dir_all(dir.path().join("notes/projects-extra")).unwrap();
    fs::write(
        dir.path().join("notes/projects/a.md"),
        "# A\n\nSee [[notes/projects/b.md]].\n",
    )
    .unwrap();
    fs::write(
        dir.path().join("notes/projects/b.md"),
        "# B\n\nunique archived word\n\n#rust\n",
    )
    .unwrap();
    fs::write(dir.path().join("notes/keep.md"), "# Keep\n\n[[B]]\n").unwrap();
    fs::write(
        dir.path().join("notes/projects-extra/c.md"),
        "# C\n\noutside prefix word\n",
    )
    .unwrap();

    let mut index = VaultIndex::open_in_memory().unwrap();
    index.rebuild(dir.path()).unwrap();
    assert!(index.toggle_favorite("notes/projects/b.md").unwrap());
    assert!(index.toggle_favorite("notes/keep.md").unwrap());

    index
        .rename_folder_prefix("notes/projects", "notes/archive/projects")
        .unwrap();

    // FTS5 rows point at the new prefix only.
    let hits = index.search("unique", 10).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "notes/archive/projects/b.md");
    assert!(index.search("unique", 10).unwrap()[0].path.starts_with("notes/archive/"));

    // The graph nodes moved without dropping or duplicating notes.
    let node_paths: Vec<_> = index
        .graph()
        .unwrap()
        .nodes
        .into_iter()
        .map(|node| node.path)
        .collect();
    assert!(node_paths.contains(&"notes/archive/projects/a.md".to_owned()));
    assert!(node_paths.contains(&"notes/archive/projects/b.md".to_owned()));
    assert!(!node_paths.contains(&"notes/projects/a.md".to_owned()));
    assert!(!node_paths.contains(&"notes/projects/b.md".to_owned()));

    // Links move with their source and resolve to the moved target.
    let outgoing = index
        .outgoing_links("notes/archive/projects/a.md")
        .unwrap();
    assert_eq!(
        outgoing[0].target_path,
        Some("notes/archive/projects/b.md".to_owned())
    );
    let backlinks = index.backlinks("notes/archive/projects/b.md").unwrap();
    let backlink_paths: Vec<_> = backlinks.iter().map(|link| link.path.as_str()).collect();
    assert!(backlink_paths.contains(&"notes/archive/projects/a.md"));
    assert!(backlink_paths.contains(&"notes/keep.md"));

    // Tags and favorites follow the notes that moved.
    assert_eq!(
        paths(&index.list_notes_by_tag("rust").unwrap()),
        vec!["notes/archive/projects/b.md"]
    );
    assert_eq!(
        index.list_favorites().unwrap(),
        vec![
            "notes/archive/projects/b.md".to_owned(),
            "notes/keep.md".to_owned(),
        ]
    );

    // A sibling folder that merely shares the string prefix is untouched.
    assert_eq!(
        index.search("outside", 10).unwrap()[0].path,
        "notes/projects-extra/c.md"
    );
}

// ---------------------------------------------------------------------------
// 9. Markdown analysis (outline, word count, drawing references in one pass)
// ---------------------------------------------------------------------------

#[test]
fn analyze_note_extracts_outline_and_ignores_fenced_code_headings() {
    let markdown = "# Title\n\nIntro text.\n\n```rust\n# not a heading\nfn hidden() {}\n```\n\n## Section\n\n### Deep ###\n";

    let analysis: souris_core::markdown::NoteAnalysis =
        souris_core::markdown::analyze_note(markdown);

    let outline: Vec<(u8, &str)> = analysis
        .outline
        .iter()
        .map(|item| (item.level, item.text.as_str()))
        .collect();
    assert_eq!(
        outline,
        vec![(1, "Title"), (2, "Section"), (3, "Deep")]
    );
}

#[test]
fn analyze_note_counts_words_outside_fenced_code_blocks() {
    let markdown =
        "alpha beta\n\n```rust\n# hidden\nfn not_counted() {}\n```\n\ngamma delta\n";

    let analysis: souris_core::markdown::NoteAnalysis =
        souris_core::markdown::analyze_note(markdown);

    assert_eq!(analysis.word_count, 4);
    assert!(analysis.drawing_references.is_empty());
}

#[test]
fn analyze_note_collects_normalized_unique_drawing_references() {
    let markdown = "# Board\n\n```excalidraw\ndrawings/one.excalidraw\n```\n\n```js\nconst ignored = true;\n```\n\n```excalidraw\n./drawings/two.excalidraw\n```\n\n~~~excalidraw\ndrawings/one.excalidraw\n~~~\n";

    let analysis: souris_core::markdown::NoteAnalysis =
        souris_core::markdown::analyze_note(markdown);

    assert_eq!(
        analysis.drawing_references,
        vec![
            "drawings/one.excalidraw".to_owned(),
            "drawings/two.excalidraw".to_owned(),
        ]
    );
}

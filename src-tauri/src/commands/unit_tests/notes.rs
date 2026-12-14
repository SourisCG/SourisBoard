use std::fs;
use std::path::{Path, PathBuf};

use souris_core::{Vault, VaultRecord};
use tempfile::{tempdir, TempDir};

use super::*;
use crate::dto::VaultSummary;

fn config_dir(dir: &TempDir) -> PathBuf {
    let path = dir.path().join("config");
    fs::create_dir_all(&path).unwrap();
    path
}

fn create_vault(dir: &TempDir, name: &str) -> Vault {
    Vault::create(dir.path().join("vault"), name).unwrap()
}

fn active_vault(config: &Path, vault: Vault) -> ActiveVault {
    let record = VaultRecord::new(vault.id(), vault.name(), vault.path());
    ActiveVault::open(config, vault, VaultSummary::from(&record)).unwrap()
}

#[test]
fn note_helpers_update_the_index_and_report_conflicts() {
    let dir = tempdir().unwrap();
    let config = config_dir(&dir);
    let mut active = active_vault(&config, create_vault(&dir, "Notes Test"));

    let created = create_note_in(&mut active, Some("notes/ideas"), "New Idea").unwrap();
    assert_eq!(created.title, "new-idea");
    assert_eq!(list_notes_from(&mut active).unwrap().len(), 1);
    assert_eq!(search_notes_in(&mut active, "idea", 10).unwrap().len(), 1);

    let saved = save_note_in(
        &mut active,
        &created.path,
        "# New Idea\n\nneedle\n",
        Some(&created.hash),
    )
    .unwrap();
    assert_eq!(search_notes_in(&mut active, "needle", 10).unwrap().len(), 1);

    let conflict = save_note_in(&mut active, &created.path, "changed", Some("wrong")).unwrap_err();
    assert_eq!(conflict, "content_conflict");
    assert_eq!(
        read_note_from(&mut active, &created.path).unwrap().hash,
        saved.hash
    );

    delete_note_in(&mut active, &created.path).unwrap();
    assert!(list_notes_from(&mut active).unwrap().is_empty());
    assert!(search_notes_in(&mut active, "needle", 10)
        .unwrap()
        .is_empty());
}

#[test]
fn backlink_snippets_escape_note_content() {
    let dir = tempdir().unwrap();
    let config = config_dir(&dir);
    let mut active = active_vault(&config, create_vault(&dir, "Backlinks Test"));
    let target = create_note_in(&mut active, None, "Target Note").unwrap();
    let source = create_note_in(&mut active, None, "Source Note").unwrap();
    save_note_in(
        &mut active,
        &source.path,
        "# Source Note\n\n<script>alert(1)</script> [[Target Note]]\n",
        Some(&source.hash),
    )
    .unwrap();

    let backlinks = get_backlinks_in(&mut active, &target.path).unwrap();

    assert_eq!(backlinks.len(), 1);
    assert_eq!(backlinks[0].path, source.path);
    assert!(backlinks[0].snippet.contains("&lt;script&gt;"));
    assert!(!backlinks[0].snippet.contains("<script>"));
    assert!(backlinks[0].snippet.contains("<mark>Target Note</mark>"));
}

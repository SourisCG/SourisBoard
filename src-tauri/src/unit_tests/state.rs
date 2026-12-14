use tempfile::{tempdir, TempDir};

use souris_core::{index_path, NoteService, VaultRecord, VaultRegistry, REGISTRY_FILE_NAME};

use super::*;
use crate::commands::notes::create_note_in;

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
fn active_vault_constructs_document_services_for_both_kinds() {
    let dir = tempdir().unwrap();
    let config = config_dir(&dir);
    let active = active_vault(&config, create_vault(&dir, "Document Services"));

    assert_eq!(active.drawings.root(), active.vault.path());
    assert_eq!(active.canvases.root(), active.vault.path());
    assert_eq!(active.drawings.directory(), "drawings");
    assert_eq!(active.canvases.directory(), "canvases");
    assert!(active.drawings.list_documents().unwrap().is_empty());
    assert!(active.canvases.list_documents().unwrap().is_empty());
}

#[test]
fn corrupt_registry_is_preserved_before_starting_empty() {
    let dir = tempdir().unwrap();
    let config = config_dir(&dir);
    let original = b"{ definitely not a registry";
    fs::write(config.join(REGISTRY_FILE_NAME), original).unwrap();

    let (registry, preserved) = load_registry_with_recovery(&config);

    assert!(registry.vaults().is_empty());
    let preserved = preserved.expect("corrupt registry should be preserved");
    assert!(preserved.exists());
    assert_eq!(fs::read(&preserved).unwrap(), original);
    assert!(!config.join(REGISTRY_FILE_NAME).exists());
    assert!(preserved
        .file_name()
        .unwrap()
        .to_string_lossy()
        .starts_with("vaults.json.corrupt-"));
}

#[test]
fn active_vault_initialization_creates_and_rebuilds_a_new_index() {
    let dir = tempdir().unwrap();
    let config = config_dir(&dir);
    let vault = create_vault(&dir, "Index Test");
    let notes = NoteService::new(vault.path()).unwrap();
    notes
        .save_note("notes/hello.md", "# Hello\n\nneedle\n", None)
        .unwrap();
    let id = vault.id().to_owned();

    let active = active_vault(&config, vault);

    assert_eq!(active.summary().id, id);
    assert_eq!(active.index.search("needle", 10).unwrap().len(), 1);
    assert!(index_path(&config, &id).exists());
}

#[test]
fn active_vault_initialization_reuses_an_existing_non_empty_index() {
    let dir = tempdir().unwrap();
    let config = config_dir(&dir);
    let vault = create_vault(&dir, "Reuse Test");
    let root = vault.path().to_path_buf();
    let id = vault.id().to_owned();
    {
        let mut active = active_vault(&config, vault);
        create_note_in(&mut active, None, "Indexed").unwrap();
    }

    fs::write(root.join("notes/external.md"), "# External\n").unwrap();
    let reopened = active_vault(&config, Vault::open(&root).unwrap());

    assert_eq!(reopened.summary().id, id);
    assert_eq!(reopened.index.search("indexed", 10).unwrap().len(), 1);
    assert!(reopened.index.search("external", 10).unwrap().is_empty());
}

#[test]
fn startup_restores_the_last_opened_vault() {
    let dir = tempdir().unwrap();
    let config = config_dir(&dir);
    let vault = create_vault(&dir, "Restore Test");
    let mut registry = VaultRegistry::new();
    registry.upsert(VaultRecord::new(
        vault.id(),
        vault.name(),
        canonical_path(vault.path()),
    ));
    registry.save(&config).unwrap();
    let state = AppState::new(
        config.clone(),
        config.clone(),
        VaultRegistry::load(&config).unwrap(),
    );

    let summary = state.restore_active().expect("vault should be restored");

    assert_eq!(summary.id, vault.id());
    assert_eq!(summary.name, "Restore Test");
    assert!(state.lock_active().unwrap().is_some());
}

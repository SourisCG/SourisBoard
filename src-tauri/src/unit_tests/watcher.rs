use std::fs;

use tempfile::tempdir;

use super::*;

#[test]
fn scan_only_collects_visible_markdown_files() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes/nested")).unwrap();
    fs::create_dir_all(dir.path().join(".hidden")).unwrap();
    fs::write(dir.path().join("notes/a.md"), "# A\n").unwrap();
    fs::write(dir.path().join("notes/nested/b.md"), "# B\n").unwrap();
    fs::write(dir.path().join("notes/ignored.txt"), "ignored").unwrap();
    fs::write(dir.path().join(".hidden/c.md"), "# C\n").unwrap();

    let files = scan_markdown_files(dir.path());

    let mut paths: Vec<String> = files
        .keys()
        .filter_map(|path| relative_path(dir.path(), path))
        .collect();
    paths.sort();
    assert_eq!(paths, vec!["notes/a.md", "notes/nested/b.md"]);
}

#[test]
fn relative_paths_use_forward_slashes() {
    let root = Path::new("/vault");
    let path = PathBuf::from("/vault/notes/nested/a.md");

    assert_eq!(
        relative_path(root, &path).as_deref(),
        Some("notes/nested/a.md")
    );
    assert_eq!(relative_path(root, Path::new("/elsewhere/a.md")), None);
}

#[test]
fn filter_self_saved_paths_suppresses_recent_app_saves() {
    let dir = tempdir().unwrap();
    let config = dir.path().join("config");
    fs::create_dir_all(&config).unwrap();
    let vault_root = dir.path().join("vault");
    let vault = souris_core::Vault::create(&vault_root, "Test").unwrap();
    let record = souris_core::VaultRecord::new(vault.id(), vault.name(), vault.path());
    let active =
        crate::state::ActiveVault::open(&config, vault, crate::dto::VaultSummary::from(&record))
            .unwrap();
    let state = AppState::new(
        config.clone(),
        dir.path().join("data"),
        souris_core::VaultRegistry::default(),
    );
    {
        let mut guard = state.lock_active().unwrap();
        *guard = Some(active);
        guard.as_mut().unwrap().mark_self_saved("notes/self.md");
    }

    let filtered = filter_self_saved_paths(
        &state,
        vec!["notes/self.md".to_owned(), "notes/external.md".to_owned()],
    );
    assert_eq!(filtered, vec!["notes/external.md"]);

    // Once consumed, a subsequent external edit to the same path is no longer suppressed.
    let second_pass = filter_self_saved_paths(&state, vec!["notes/self.md".to_owned()]);
    assert_eq!(second_pass, vec!["notes/self.md"]);
}

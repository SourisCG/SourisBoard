use std::collections::HashMap;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use souris_core::{
    index_path, registry_path, AssetError, AssetService, DocumentError, DocumentKind,
    FileDocumentService, IndexError, NoteError, NoteService, RegistryError, Vault, VaultError,
    VaultIndex, VaultRecord, VaultRegistry, REGISTRY_FILE_NAME,
};
use time::format_description::FormatItem;
use time::macros::format_description;
use time::OffsetDateTime;

use crate::drive;
use crate::dto::VaultSummary;

pub(crate) const ERROR_IO: &str = "io_error";
pub(crate) const ERROR_VAULT_NOT_FOUND: &str = "vault_not_found";
const CORRUPT_REGISTRY_TIMESTAMP_FORMAT: &[FormatItem<'static>] =
    format_description!("[year][month][day]T[hour][minute][second].[subsecond digits:3]Z");

const SELF_SAVE_TTL: Duration = Duration::from_secs(10);

pub(crate) struct ActiveVault {
    pub(crate) vault: Vault,
    pub(crate) notes: NoteService,
    pub(crate) drawings: FileDocumentService,
    pub(crate) canvases: FileDocumentService,
    pub(crate) assets: AssetService,
    pub(crate) index: VaultIndex,
    pub(crate) summary: VaultSummary,
    pub(crate) self_saved_notes: HashMap<String, Instant>,
}

impl ActiveVault {
    pub(crate) fn open(
        config_dir: &Path,
        vault: Vault,
        mut summary: VaultSummary,
    ) -> Result<Self, String> {
        summary.id = vault.id().to_owned();
        summary.name = vault.name().to_owned();
        summary.path = path_string(vault.path());
        let notes = NoteService::new(vault.path()).map_err(note_error)?;
        let drawings = FileDocumentService::for_drawings(vault.path()).map_err(document_error)?;
        let canvases = FileDocumentService::for_canvases(vault.path()).map_err(document_error)?;
        let assets = AssetService::new(vault.path()).map_err(asset_error)?;
        let index_file = index_path(config_dir, vault.id());
        let index = open_or_rebuild_index(vault.path(), &index_file)?;
        Ok(Self {
            vault,
            notes,
            drawings,
            canvases,
            assets,
            index,
            summary,
            self_saved_notes: HashMap::new(),
        })
    }

    pub(crate) fn mark_self_saved(&mut self, relative_path: &str) {
        let now = Instant::now();
        self.self_saved_notes
            .retain(|_, ts| now.duration_since(*ts) < SELF_SAVE_TTL);
        self.self_saved_notes.insert(relative_path.to_string(), now);
    }

    pub(crate) fn consume_self_saved(&mut self, relative_path: &str) -> bool {
        let Some(ts) = self.self_saved_notes.remove(relative_path) else {
            return false;
        };
        ts.elapsed() < SELF_SAVE_TTL
    }

    pub(crate) fn summary(&self) -> VaultSummary {
        let mut summary = self.summary.clone();
        summary.id = self.vault.id().to_owned();
        summary.name = self.vault.name().to_owned();
        summary.path = path_string(self.vault.path());
        summary
    }

    pub(crate) fn documents(&self, kind: DocumentKind) -> &FileDocumentService {
        match kind {
            DocumentKind::Drawing => &self.drawings,
            DocumentKind::Canvas => &self.canvases,
        }
    }
}

#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) config_dir: Arc<PathBuf>,
    pub(crate) registry: Arc<Mutex<VaultRegistry>>,
    pub(crate) active: Arc<Mutex<Option<ActiveVault>>>,
    pub(crate) drive: Arc<drive::DriveManager>,
}

impl AppState {
    pub(crate) fn new(config_dir: PathBuf, data_dir: PathBuf, registry: VaultRegistry) -> Self {
        let drive = drive::DriveManager::with_keyring(&config_dir, &data_dir);
        Self {
            config_dir: Arc::new(config_dir),
            registry: Arc::new(Mutex::new(registry)),
            active: Arc::new(Mutex::new(None)),
            drive: Arc::new(drive),
        }
    }

    pub(crate) fn config_dir(&self) -> &Path {
        self.config_dir.as_path()
    }

    pub(crate) fn lock_registry(&self) -> Result<MutexGuard<'_, VaultRegistry>, String> {
        self.registry.lock().map_err(|_| ERROR_IO.to_owned())
    }

    pub(crate) fn lock_active(&self) -> Result<MutexGuard<'_, Option<ActiveVault>>, String> {
        self.active.lock().map_err(|_| ERROR_IO.to_owned())
    }

    pub(crate) fn save_registry(&self, registry: &VaultRegistry) -> Result<(), String> {
        registry.save(self.config_dir()).map_err(|error| {
            eprintln!("failed to save vault registry: {error}");
            ERROR_IO.to_owned()
        })
    }

    pub(crate) fn register_vault(&self, vault: &Vault) -> Result<VaultSummary, String> {
        let mut registry = self.lock_registry()?;
        let path = canonical_path(vault.path());
        let record = match registry.find(vault.id()) {
            Some(existing) => {
                let mut record = existing.clone();
                record.name = vault.name().to_owned();
                record.path = path;
                record
            }
            None => VaultRecord::new(vault.id(), vault.name(), path),
        };
        registry.upsert(record);
        registry.touch(vault.id());
        self.save_registry(&registry)?;
        registry
            .find(vault.id())
            .map(VaultSummary::from)
            .ok_or_else(|| ERROR_VAULT_NOT_FOUND.to_owned())
    }

    pub(crate) fn activate(&self, vault: Vault, summary: VaultSummary) -> Result<(), String> {
        let context = ActiveVault::open(self.config_dir(), vault, summary)?;
        *self.lock_active()? = Some(context);
        Ok(())
    }

    pub(crate) fn restore_active(&self) -> Option<VaultSummary> {
        let record = {
            let registry = self.registry.lock().ok()?;
            registry.sorted().first().map(|record| (*record).clone())?
        };
        let vault = match Vault::open(&record.path) {
            Ok(vault) => vault,
            Err(error) => {
                eprintln!(
                    "failed to restore last-opened vault at {}: {error}",
                    record.path.display()
                );
                return None;
            }
        };
        match ActiveVault::open(self.config_dir(), vault, VaultSummary::from(&record)) {
            Ok(context) => {
                let summary = context.summary();
                let mut active = self.active.lock().ok()?;
                *active = Some(context);
                Some(summary)
            }
            Err(error) => {
                eprintln!(
                    "failed to initialize index for last-opened vault {}: {error}",
                    record.path.display()
                );
                None
            }
        }
    }

    pub(crate) fn with_active<T>(
        &self,
        operation: impl FnOnce(&mut ActiveVault) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut guard = self.lock_active()?;
        let active = guard
            .as_mut()
            .ok_or_else(|| ERROR_VAULT_NOT_FOUND.to_owned())?;
        operation(active)
    }
}

pub(crate) fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

pub(crate) fn canonical_path(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

pub(crate) fn vault_error(error: VaultError) -> String {
    error.code().to_owned()
}

pub(crate) fn note_error(error: NoteError) -> String {
    error.code().to_owned()
}

pub(crate) fn document_error(error: DocumentError) -> String {
    error.code().to_owned()
}

pub(crate) fn asset_error(error: AssetError) -> String {
    error.code().to_owned()
}

pub(crate) fn index_error(error: IndexError) -> String {
    error.code().to_owned()
}

pub(crate) fn load_registry_with_recovery(config_dir: &Path) -> (VaultRegistry, Option<PathBuf>) {
    match VaultRegistry::load(config_dir) {
        Ok(registry) => (registry, None),
        Err(error) => {
            let mut preserved = None;
            if matches!(error, RegistryError::InvalidRegistry { .. }) {
                match preserve_corrupt_registry(config_dir) {
                    Ok(path) => {
                        eprintln!("preserved corrupt vault registry at {}", path.display());
                        preserved = Some(path);
                    }
                    Err(preserve_error) => {
                        eprintln!("failed to preserve corrupt vault registry: {preserve_error}");
                    }
                }
            }
            eprintln!("failed to load vault registry: {error}");
            (VaultRegistry::new(), preserved)
        }
    }
}

fn preserve_corrupt_registry(config_dir: &Path) -> std::io::Result<PathBuf> {
    let source = registry_path(config_dir);
    let stamp = OffsetDateTime::now_utc()
        .format(CORRUPT_REGISTRY_TIMESTAMP_FORMAT)
        .expect("the built-in registry timestamp format is valid");
    let mut destination = config_dir.join(format!("{REGISTRY_FILE_NAME}.corrupt-{stamp}"));
    let mut counter = 1u32;
    while destination.exists() {
        destination = config_dir.join(format!("{REGISTRY_FILE_NAME}.corrupt-{stamp}-{counter}"));
        counter += 1;
    }
    fs::rename(&source, &destination)?;
    Ok(destination)
}

fn open_or_rebuild_index(vault_root: &Path, index_file: &Path) -> Result<VaultIndex, String> {
    let missing_or_empty = match fs::metadata(index_file) {
        Ok(metadata) => !metadata.is_file() || metadata.len() == 0,
        Err(error) if error.kind() == ErrorKind::NotFound => true,
        Err(error) => {
            eprintln!(
                "failed to inspect index at {}: {error}",
                index_file.display()
            );
            return Err(ERROR_IO.to_owned());
        }
    };

    let mut index = VaultIndex::open_at(index_file).map_err(index_error)?;
    let note_count: i64 = index
        .connection()
        .query_row("SELECT COUNT(*) FROM notes", [], |row| row.get(0))
        .map_err(|error| index_error(IndexError::from(error)))?;

    if missing_or_empty || note_count == 0 {
        index.rebuild(vault_root).map_err(index_error)?;
    }
    Ok(index)
}

pub(crate) async fn run_blocking<T, F>(task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| {
            eprintln!("background task failed: {error}");
            ERROR_IO.to_owned()
        })?
}

#[cfg(test)]
mod tests {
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
}

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Serialize;
use souris_core::{
    default_vault_path, format_rfc3339_millis, index_path, normalize_note_text, parse_note,
    registry_path, Backlink, DocumentError, DocumentKind, FileDocument, FileDocumentService,
    FileSummary, Graph, GraphNode, IndexError, NoteError, NoteFile, NoteService, NoteSummary,
    RegistryError, SaveDocumentResult, SaveResult, SearchHit, TagCount, Vault, VaultError,
    VaultIndex, VaultRecord, VaultRegistry, REGISTRY_FILE_NAME,
};
use tauri::{Manager, State};
use time::format_description::FormatItem;
use time::macros::format_description;
use time::OffsetDateTime;

mod drive;

const ERROR_IO: &str = "io_error";
const ERROR_VAULT_NOT_FOUND: &str = "vault_not_found";
const CORRUPT_REGISTRY_TIMESTAMP_FORMAT: &[FormatItem<'static>] =
    format_description!("[year][month][day]T[hour][minute][second].[subsecond digits:3]Z");

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultSummary {
    id: String,
    name: String,
    path: String,
    last_opened_at: String,
}

impl From<&VaultRecord> for VaultSummary {
    fn from(record: &VaultRecord) -> Self {
        Self {
            id: record.id.clone(),
            name: record.name.clone(),
            path: path_string(&record.path),
            last_opened_at: format_rfc3339_millis(&record.last_opened_at),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct NoteSummaryDto {
    path: String,
    title: String,
    mtime: i64,
}

impl From<NoteSummary> for NoteSummaryDto {
    fn from(summary: NoteSummary) -> Self {
        Self {
            path: summary.path,
            title: summary.title,
            mtime: summary.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct NoteFileDto {
    path: String,
    title: String,
    content: String,
    hash: String,
    mtime: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveResultDto {
    hash: String,
    mtime: i64,
}

impl From<SaveResult> for SaveResultDto {
    fn from(result: SaveResult) -> Self {
        Self {
            hash: result.hash,
            mtime: result.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileSummaryDto {
    path: String,
    title: String,
    mtime: i64,
}

impl From<FileSummary> for FileSummaryDto {
    fn from(summary: FileSummary) -> Self {
        Self {
            path: summary.path,
            title: summary.title,
            mtime: summary.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileDocumentDto {
    path: String,
    title: String,
    content: String,
    mtime: i64,
}

impl From<FileDocument> for FileDocumentDto {
    fn from(document: FileDocument) -> Self {
        Self {
            path: document.path,
            title: document.title,
            content: document.content,
            mtime: document.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveDocumentResultDto {
    mtime: i64,
}

impl From<SaveDocumentResult> for SaveDocumentResultDto {
    fn from(result: SaveDocumentResult) -> Self {
        Self {
            mtime: result.mtime,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchHitDto {
    path: String,
    title: String,
    snippet: String,
}

impl From<SearchHit> for SearchHitDto {
    fn from(hit: SearchHit) -> Self {
        Self {
            path: hit.path,
            title: hit.title,
            snippet: hit.snippet,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct BacklinkDto {
    path: String,
    title: String,
    snippet: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct TagCountDto {
    tag: String,
    count: usize,
}

impl From<TagCount> for TagCountDto {
    fn from(tag: TagCount) -> Self {
        Self {
            tag: tag.tag,
            count: tag.count,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphNodeDto {
    id: String,
    path: String,
    title: String,
}

impl From<GraphNode> for GraphNodeDto {
    fn from(node: GraphNode) -> Self {
        Self {
            id: node.path.clone(),
            path: node.path,
            title: node.title,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphEdgeDto {
    source: String,
    target: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphDto {
    nodes: Vec<GraphNodeDto>,
    edges: Vec<GraphEdgeDto>,
}

impl From<Graph> for GraphDto {
    fn from(graph: Graph) -> Self {
        Self {
            nodes: graph.nodes.into_iter().map(GraphNodeDto::from).collect(),
            edges: graph
                .edges
                .into_iter()
                .filter_map(|edge| {
                    edge.target.map(|target| GraphEdgeDto {
                        source: edge.source,
                        target,
                    })
                })
                .collect(),
        }
    }
}

struct ActiveVault {
    vault: Vault,
    notes: NoteService,
    drawings: FileDocumentService,
    canvases: FileDocumentService,
    index: VaultIndex,
    summary: VaultSummary,
}

impl ActiveVault {
    fn open(config_dir: &Path, vault: Vault, mut summary: VaultSummary) -> Result<Self, String> {
        summary.id = vault.id().to_owned();
        summary.name = vault.name().to_owned();
        summary.path = path_string(vault.path());
        let notes = NoteService::new(vault.path()).map_err(note_error)?;
        let drawings = FileDocumentService::for_drawings(vault.path()).map_err(document_error)?;
        let canvases = FileDocumentService::for_canvases(vault.path()).map_err(document_error)?;
        let index_file = index_path(config_dir, vault.id());
        let index = open_or_rebuild_index(vault.path(), &index_file)?;
        Ok(Self {
            vault,
            notes,
            drawings,
            canvases,
            index,
            summary,
        })
    }

    fn summary(&self) -> VaultSummary {
        let mut summary = self.summary.clone();
        summary.id = self.vault.id().to_owned();
        summary.name = self.vault.name().to_owned();
        summary.path = path_string(self.vault.path());
        summary
    }

    fn documents(&self, kind: DocumentKind) -> &FileDocumentService {
        match kind {
            DocumentKind::Drawing => &self.drawings,
            DocumentKind::Canvas => &self.canvases,
        }
    }
}

#[derive(Clone)]
struct AppState {
    config_dir: Arc<PathBuf>,
    registry: Arc<Mutex<VaultRegistry>>,
    active: Arc<Mutex<Option<ActiveVault>>>,
    drive: Arc<drive::DriveManager>,
}

impl AppState {
    fn new(config_dir: PathBuf, data_dir: PathBuf, registry: VaultRegistry) -> Self {
        let drive = drive::DriveManager::with_keyring(&config_dir, &data_dir);
        Self {
            config_dir: Arc::new(config_dir),
            registry: Arc::new(Mutex::new(registry)),
            active: Arc::new(Mutex::new(None)),
            drive: Arc::new(drive),
        }
    }

    fn config_dir(&self) -> &Path {
        self.config_dir.as_path()
    }

    fn lock_registry(&self) -> Result<MutexGuard<'_, VaultRegistry>, String> {
        self.registry.lock().map_err(|_| ERROR_IO.to_owned())
    }

    fn lock_active(&self) -> Result<MutexGuard<'_, Option<ActiveVault>>, String> {
        self.active.lock().map_err(|_| ERROR_IO.to_owned())
    }

    fn save_registry(&self, registry: &VaultRegistry) -> Result<(), String> {
        registry.save(self.config_dir()).map_err(|error| {
            eprintln!("failed to save vault registry: {error}");
            ERROR_IO.to_owned()
        })
    }

    fn register_vault(&self, vault: &Vault) -> Result<VaultSummary, String> {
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

    fn activate(&self, vault: Vault, summary: VaultSummary) -> Result<(), String> {
        let context = ActiveVault::open(self.config_dir(), vault, summary)?;
        *self.lock_active()? = Some(context);
        Ok(())
    }

    fn restore_active(&self) -> Option<VaultSummary> {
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

    fn with_active<T>(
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

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn canonical_path(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

fn vault_error(error: VaultError) -> String {
    error.code().to_owned()
}

fn note_error(error: NoteError) -> String {
    error.code().to_owned()
}

fn document_error(error: DocumentError) -> String {
    error.code().to_owned()
}

fn index_error(error: IndexError) -> String {
    error.code().to_owned()
}

fn load_registry_with_recovery(config_dir: &Path) -> (VaultRegistry, Option<PathBuf>) {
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

fn note_stem(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_owned())
}

fn note_title_from_content(path: &str, content: &str) -> String {
    parse_note(&note_stem(path), content).title
}

fn note_file_dto(file: NoteFile) -> NoteFileDto {
    let title = note_title_from_content(&file.path, &file.content);
    NoteFileDto {
        path: file.path,
        title,
        content: file.content,
        hash: file.hash,
        mtime: file.mtime,
    }
}

fn list_notes_from(active: &mut ActiveVault) -> Result<Vec<NoteSummaryDto>, String> {
    let notes = active.notes.list_notes().map_err(note_error)?;
    Ok(notes.into_iter().map(NoteSummaryDto::from).collect())
}

fn create_note_in(
    active: &mut ActiveVault,
    folder: Option<&str>,
    title: &str,
) -> Result<NoteFileDto, String> {
    let file = active
        .notes
        .create_note(folder, title)
        .map_err(note_error)?;
    let parsed = parse_note(&note_stem(&file.path), &file.content);
    active
        .index
        .upsert_note(&file.path, &parsed, &file.hash, file.mtime)
        .map_err(index_error)?;
    Ok(NoteFileDto {
        path: file.path,
        title: parsed.title,
        content: file.content,
        hash: file.hash,
        mtime: file.mtime,
    })
}

fn read_note_from(active: &mut ActiveVault, path: &str) -> Result<NoteFileDto, String> {
    let file = active.notes.read_note(path).map_err(note_error)?;
    Ok(note_file_dto(file))
}

fn save_note_in(
    active: &mut ActiveVault,
    path: &str,
    content: &str,
    expected_hash: Option<&str>,
) -> Result<SaveResultDto, String> {
    let result = active
        .notes
        .save_note(path, content, expected_hash)
        .map_err(note_error)?;
    let normalized = normalize_note_text(content);
    let parsed = parse_note(&note_stem(&result.path), &normalized);
    active
        .index
        .upsert_note(&result.path, &parsed, &result.hash, result.mtime)
        .map_err(index_error)?;
    Ok(SaveResultDto::from(result))
}

fn delete_note_in(active: &mut ActiveVault, path: &str) -> Result<(), String> {
    let deleted = active.notes.delete_note(path).map_err(note_error)?;
    active
        .index
        .remove_note(&deleted.path)
        .map_err(index_error)?;
    Ok(())
}

fn list_documents_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
) -> Result<Vec<FileSummaryDto>, String> {
    let documents = active
        .documents(kind)
        .list_documents()
        .map_err(document_error)?;
    Ok(documents.into_iter().map(FileSummaryDto::from).collect())
}

fn create_document_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
    title: &str,
) -> Result<FileDocumentDto, String> {
    let document = active
        .documents(kind)
        .create_document(title)
        .map_err(document_error)?;
    Ok(FileDocumentDto::from(document))
}

fn read_document_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
    path: &str,
) -> Result<FileDocumentDto, String> {
    let document = active
        .documents(kind)
        .read_document(path)
        .map_err(document_error)?;
    Ok(FileDocumentDto::from(document))
}

fn save_document_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
    path: &str,
    content: &str,
    expected_mtime: Option<i64>,
) -> Result<SaveDocumentResultDto, String> {
    let result = active
        .documents(kind)
        .save_document(path, content, expected_mtime)
        .map_err(document_error)?;
    Ok(SaveDocumentResultDto::from(result))
}

fn delete_document_in(
    active: &mut ActiveVault,
    kind: DocumentKind,
    path: &str,
) -> Result<(), String> {
    active
        .documents(kind)
        .delete_document(path)
        .map_err(document_error)?;
    Ok(())
}

fn search_notes_in(
    active: &mut ActiveVault,
    query: &str,
    limit: usize,
) -> Result<Vec<SearchHitDto>, String> {
    let hits = active.index.search(query, limit).map_err(index_error)?;
    Ok(hits.into_iter().map(SearchHitDto::from).collect())
}

fn get_backlinks_in(active: &mut ActiveVault, path: &str) -> Result<Vec<BacklinkDto>, String> {
    let links = active.index.backlinks(path).map_err(index_error)?;
    Ok(links
        .into_iter()
        .map(|link| {
            let snippet = backlink_snippet(&active.notes, &link).unwrap_or_default();
            BacklinkDto {
                path: link.path,
                title: link.title,
                snippet,
            }
        })
        .collect())
}

fn get_tags_in(active: &mut ActiveVault) -> Result<Vec<TagCountDto>, String> {
    let tags = active.index.tags().map_err(index_error)?;
    Ok(tags.into_iter().map(TagCountDto::from).collect())
}

fn get_graph_in(active: &mut ActiveVault) -> Result<GraphDto, String> {
    let graph = active.index.graph().map_err(index_error)?;
    Ok(GraphDto::from(graph))
}

fn backlink_snippet(notes: &NoteService, link: &Backlink) -> Option<String> {
    let note = notes.read_note(&link.path).ok()?;
    Some(snippet_from_content(&note.content, &link.target_raw))
}

fn snippet_from_content(content: &str, target: &str) -> String {
    const BEFORE: usize = 60;
    const AFTER: usize = 120;

    let direct = if target.is_empty() {
        None
    } else {
        content.find(target)
    };
    let prefixed = if direct.is_none() && !target.is_empty() {
        content.find(&format!("[[{target}"))
    } else {
        None
    };
    let Some(index) = direct.or(prefixed) else {
        return truncate_escaped(content, BEFORE + AFTER);
    };

    let mark_start = if direct.is_some() { index } else { index + 2 };
    let mark_end = mark_start + target.len();
    let before_chars = content[..index].chars().count();

    let before: String = content[..index]
        .chars()
        .rev()
        .take(BEFORE)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let after_chars = content[mark_end..].chars().count();
    let after: String = content[mark_end..].chars().take(AFTER).collect();

    let mut output = String::new();
    if before_chars > BEFORE {
        output.push('…');
    }
    output.push_str(&collapse_whitespace(&escape_html(&before)));
    output.push_str("<mark>");
    output.push_str(&escape_html(&content[mark_start..mark_end]));
    output.push_str("</mark>");
    output.push_str(&collapse_whitespace(&escape_html(&after)));
    if after_chars > AFTER {
        output.push('…');
    }
    output.trim().to_owned()
}

fn truncate_escaped(content: &str, limit: usize) -> String {
    let truncated: String = content.chars().take(limit).collect();
    let mut output = collapse_whitespace(&escape_html(&truncated));
    if content.chars().count() > limit {
        output.push('…');
    }
    output
}

fn collapse_whitespace(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn escape_html(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '"' => output.push_str("&quot;"),
            '\'' => output.push_str("&#39;"),
            _ => output.push(ch),
        }
    }
    output
}

async fn run_blocking<T, F>(task: F) -> Result<T, String>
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

#[tauri::command]
fn get_default_vault_path() -> Result<String, String> {
    Ok(path_string(&default_vault_path()))
}

#[tauri::command]
fn list_vaults(state: State<'_, AppState>) -> Result<Vec<VaultSummary>, String> {
    let registry = state.lock_registry()?;
    Ok(registry
        .sorted()
        .into_iter()
        .map(VaultSummary::from)
        .collect())
}

#[tauri::command]
async fn create_vault(
    path: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<VaultSummary, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        let vault = Vault::create(path, &name).map_err(vault_error)?;
        let summary = state.register_vault(&vault)?;
        state.activate(vault, summary.clone())?;
        Ok(summary)
    })
    .await
}

#[tauri::command]
async fn open_vault(path: String, state: State<'_, AppState>) -> Result<VaultSummary, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        let vault = Vault::open(path).map_err(vault_error)?;
        let summary = state.register_vault(&vault)?;
        state.activate(vault, summary.clone())?;
        Ok(summary)
    })
    .await
}

#[tauri::command]
fn remove_vault(id: String, state: State<'_, AppState>) -> Result<(), String> {
    {
        let mut registry = state.lock_registry()?;
        if registry.remove(&id).is_none() {
            return Err(ERROR_VAULT_NOT_FOUND.to_owned());
        }
        state.save_registry(&registry)?;
    }

    let mut active = state.lock_active()?;
    if active.as_ref().is_some_and(|vault| vault.vault.id() == id) {
        *active = None;
    }
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
async fn move_vault(
    id: String,
    new_path: String,
    state: State<'_, AppState>,
) -> Result<VaultSummary, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        let record = {
            let registry = state.lock_registry()?;
            registry
                .find(&id)
                .cloned()
                .ok_or_else(|| ERROR_VAULT_NOT_FOUND.to_owned())?
        };
        let vault = Vault::open(&record.path).map_err(vault_error)?;
        let moved = vault.move_to(new_path).map_err(vault_error)?;
        let summary = {
            let mut registry = state.lock_registry()?;
            if !registry.update_path(&id, canonical_path(moved.path())) {
                return Err(ERROR_VAULT_NOT_FOUND.to_owned());
            }
            registry.touch(&id);
            state.save_registry(&registry)?;
            registry
                .find(&id)
                .map(VaultSummary::from)
                .ok_or_else(|| ERROR_VAULT_NOT_FOUND.to_owned())?
        };
        state.activate(moved, summary.clone())?;
        Ok(summary)
    })
    .await
}

#[tauri::command]
fn get_active_vault(state: State<'_, AppState>) -> Result<Option<VaultSummary>, String> {
    let active = state.lock_active()?;
    Ok(active.as_ref().map(ActiveVault::summary))
}

#[tauri::command]
async fn list_notes(state: State<'_, AppState>) -> Result<Vec<NoteSummaryDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(list_notes_from)).await
}

#[tauri::command]
async fn create_note(
    folder: Option<String>,
    title: String,
    state: State<'_, AppState>,
) -> Result<NoteFileDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| create_note_in(active, folder.as_deref(), &title))
    })
    .await
}

#[tauri::command]
async fn read_note(path: String, state: State<'_, AppState>) -> Result<NoteFileDto, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| read_note_from(active, &path))).await
}

#[tauri::command(rename_all = "camelCase")]
async fn save_note(
    path: String,
    content: String,
    expected_hash: Option<String>,
    state: State<'_, AppState>,
) -> Result<SaveResultDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| save_note_in(active, &path, &content, expected_hash.as_deref()))
    })
    .await
}

#[tauri::command]
async fn delete_note(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| delete_note_in(active, &path))).await
}

#[tauri::command]
async fn list_drawings(state: State<'_, AppState>) -> Result<Vec<FileSummaryDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| list_documents_in(active, DocumentKind::Drawing))
    })
    .await
}

#[tauri::command]
async fn create_drawing(
    title: String,
    state: State<'_, AppState>,
) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| create_document_in(active, DocumentKind::Drawing, &title))
    })
    .await
}

#[tauri::command]
async fn read_drawing(path: String, state: State<'_, AppState>) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| read_document_in(active, DocumentKind::Drawing, &path))
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
async fn save_drawing(
    path: String,
    content: String,
    expected_mtime: Option<i64>,
    state: State<'_, AppState>,
) -> Result<SaveDocumentResultDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            save_document_in(
                active,
                DocumentKind::Drawing,
                &path,
                &content,
                expected_mtime,
            )
        })
    })
    .await
}

#[tauri::command]
async fn delete_drawing(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| delete_document_in(active, DocumentKind::Drawing, &path))
    })
    .await
}

#[tauri::command]
async fn list_canvases(state: State<'_, AppState>) -> Result<Vec<FileSummaryDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| list_documents_in(active, DocumentKind::Canvas))
    })
    .await
}

#[tauri::command]
async fn create_canvas(
    title: String,
    state: State<'_, AppState>,
) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| create_document_in(active, DocumentKind::Canvas, &title))
    })
    .await
}

#[tauri::command]
async fn read_canvas(path: String, state: State<'_, AppState>) -> Result<FileDocumentDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| read_document_in(active, DocumentKind::Canvas, &path))
    })
    .await
}

#[tauri::command(rename_all = "camelCase")]
async fn save_canvas(
    path: String,
    content: String,
    expected_mtime: Option<i64>,
    state: State<'_, AppState>,
) -> Result<SaveDocumentResultDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            save_document_in(
                active,
                DocumentKind::Canvas,
                &path,
                &content,
                expected_mtime,
            )
        })
    })
    .await
}

#[tauri::command]
async fn delete_canvas(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| delete_document_in(active, DocumentKind::Canvas, &path))
    })
    .await
}

#[tauri::command]
async fn search_notes(
    query: String,
    limit: usize,
    state: State<'_, AppState>,
) -> Result<Vec<SearchHitDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| search_notes_in(active, &query, limit))).await
}

#[tauri::command]
async fn get_backlinks(
    path: String,
    state: State<'_, AppState>,
) -> Result<Vec<BacklinkDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| get_backlinks_in(active, &path))).await
}

#[tauri::command]
async fn get_tags(state: State<'_, AppState>) -> Result<Vec<TagCountDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(get_tags_in)).await
}

#[tauri::command]
async fn get_graph(state: State<'_, AppState>) -> Result<GraphDto, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(get_graph_in)).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));

    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            let (registry, _) = load_registry_with_recovery(&config_dir);
            let state = AppState::new(config_dir, data_dir, registry);
            state.drive.hydrate();
            if let Some(summary) = state.restore_active() {
                eprintln!("restored active vault: {}", summary.path);
            }
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_default_vault_path,
            list_vaults,
            create_vault,
            open_vault,
            remove_vault,
            move_vault,
            get_active_vault,
            list_notes,
            create_note,
            read_note,
            save_note,
            delete_note,
            list_drawings,
            create_drawing,
            read_drawing,
            save_drawing,
            delete_drawing,
            list_canvases,
            create_canvas,
            read_canvas,
            save_canvas,
            delete_canvas,
            search_notes,
            get_backlinks,
            get_tags,
            get_graph,
            drive::drive_get_settings,
            drive::drive_set_client_id,
            drive::drive_connect,
            drive::drive_disconnect,
            drive::drive_status,
            drive::drive_get_selection,
            drive::drive_set_selection,
            drive::drive_sync_now,
            drive::drive_get_conflicts,
            drive::drive_resolve_conflict
        ])
        .run(tauri::generate_context!())
        .expect("failed to run SourisBoard");
}

#[cfg(test)]
mod tests {
    use tempfile::{tempdir, TempDir};

    use super::*;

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
    fn dto_conversions_map_core_fields() {
        let summary = NoteSummary {
            path: "notes/a.md".to_owned(),
            title: "Alpha".to_owned(),
            hash: "hash-a".to_owned(),
            mtime: 11,
        };
        assert_eq!(
            NoteSummaryDto::from(summary),
            NoteSummaryDto {
                path: "notes/a.md".to_owned(),
                title: "Alpha".to_owned(),
                mtime: 11,
            }
        );

        let file = NoteFile {
            path: "notes/b.md".to_owned(),
            content: "---\ntitle: Front\n---\n# Heading\n".to_owned(),
            hash: "hash-b".to_owned(),
            mtime: 12,
        };
        let dto = note_file_dto(file);
        assert_eq!(dto.title, "Front");
        assert_eq!(dto.path, "notes/b.md");
        assert_eq!(dto.hash, "hash-b");
        assert_eq!(dto.mtime, 12);

        let save = SaveResult {
            path: "notes/b.md".to_owned(),
            hash: "hash-c".to_owned(),
            mtime: 13,
            created: false,
        };
        assert_eq!(
            SaveResultDto::from(save),
            SaveResultDto {
                hash: "hash-c".to_owned(),
                mtime: 13,
            }
        );

        let hit = SearchHit {
            path: "notes/b.md".to_owned(),
            title: "Front".to_owned(),
            snippet: "<mark>needle</mark>".to_owned(),
        };
        assert_eq!(
            SearchHitDto::from(hit),
            SearchHitDto {
                path: "notes/b.md".to_owned(),
                title: "Front".to_owned(),
                snippet: "<mark>needle</mark>".to_owned(),
            }
        );

        assert_eq!(
            TagCountDto::from(TagCount {
                tag: "rust".to_owned(),
                count: 2,
            }),
            TagCountDto {
                tag: "rust".to_owned(),
                count: 2,
            }
        );
    }

    #[test]
    fn document_dto_conversions_match_the_frontend_contract() {
        let summary = FileSummary {
            path: "drawings/a.excalidraw".to_owned(),
            title: "a".to_owned(),
            hash: "hash-a".to_owned(),
            mtime: 21,
        };
        let summary_dto = FileSummaryDto::from(summary);
        assert_eq!(
            summary_dto,
            FileSummaryDto {
                path: "drawings/a.excalidraw".to_owned(),
                title: "a".to_owned(),
                mtime: 21,
            }
        );
        assert_eq!(
            serde_json::to_value(&summary_dto).unwrap(),
            serde_json::json!({
                "path": "drawings/a.excalidraw",
                "title": "a",
                "mtime": 21,
            })
        );

        let document = FileDocument {
            path: "canvases/b.canvas.json".to_owned(),
            title: "b".to_owned(),
            content: "{\"nodes\":[],\"edges\":[]}".to_owned(),
            hash: "hash-b".to_owned(),
            mtime: 22,
        };
        let document_dto = FileDocumentDto::from(document);
        assert_eq!(
            document_dto,
            FileDocumentDto {
                path: "canvases/b.canvas.json".to_owned(),
                title: "b".to_owned(),
                content: "{\"nodes\":[],\"edges\":[]}".to_owned(),
                mtime: 22,
            }
        );
        assert_eq!(
            serde_json::to_value(&document_dto).unwrap(),
            serde_json::json!({
                "path": "canvases/b.canvas.json",
                "title": "b",
                "content": "{\"nodes\":[],\"edges\":[]}",
                "mtime": 22,
            })
        );

        let save = SaveDocumentResult {
            path: "canvases/b.canvas.json".to_owned(),
            hash: "hash-c".to_owned(),
            mtime: 23,
            created: false,
        };
        let save_dto = SaveDocumentResultDto::from(save);
        assert_eq!(save_dto, SaveDocumentResultDto { mtime: 23 });
        assert_eq!(
            serde_json::to_value(&save_dto).unwrap(),
            serde_json::json!({ "mtime": 23 })
        );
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
    fn document_helpers_cover_create_read_save_conflict_and_delete() {
        let dir = tempdir().unwrap();
        let config = config_dir(&dir);
        let mut active = active_vault(&config, create_vault(&dir, "Documents Test"));

        let drawing = create_document_in(&mut active, DocumentKind::Drawing, "Board").unwrap();
        assert_eq!(drawing.path, "drawings/board.excalidraw");
        assert_eq!(drawing.title, "board");
        assert_eq!(
            list_documents_in(&mut active, DocumentKind::Drawing)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            read_document_in(&mut active, DocumentKind::Drawing, &drawing.path)
                .unwrap()
                .content,
            drawing.content
        );

        let saved = save_document_in(
            &mut active,
            DocumentKind::Drawing,
            &drawing.path,
            "{\"type\":\"excalidraw\",\"version\":2}",
            Some(drawing.mtime),
        )
        .unwrap();
        assert!(saved.mtime >= drawing.mtime);

        let conflict = save_document_in(
            &mut active,
            DocumentKind::Drawing,
            &drawing.path,
            "{\"changed\":true}",
            Some(saved.mtime.saturating_add(1)),
        )
        .unwrap_err();
        assert_eq!(conflict, "content_conflict");

        let invalid = save_document_in(
            &mut active,
            DocumentKind::Drawing,
            &drawing.path,
            "not json",
            None,
        )
        .unwrap_err();
        assert_eq!(invalid, "invalid_content");

        let canvas = create_document_in(&mut active, DocumentKind::Canvas, "Flow").unwrap();
        assert_eq!(canvas.path, "canvases/flow.canvas.json");
        assert_eq!(
            list_documents_in(&mut active, DocumentKind::Canvas)
                .unwrap()
                .len(),
            1
        );

        delete_document_in(&mut active, DocumentKind::Drawing, &drawing.path).unwrap();
        assert!(list_documents_in(&mut active, DocumentKind::Drawing)
            .unwrap()
            .is_empty());
        delete_document_in(&mut active, DocumentKind::Canvas, &canvas.path).unwrap();
        assert!(list_documents_in(&mut active, DocumentKind::Canvas)
            .unwrap()
            .is_empty());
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

    #[test]
    fn note_helpers_update_the_index_and_report_conflicts() {
        let dir = tempdir().unwrap();
        let config = config_dir(&dir);
        let mut active = active_vault(&config, create_vault(&dir, "Notes Test"));

        let created = create_note_in(&mut active, Some("notes/ideas"), "New Idea").unwrap();
        assert_eq!(created.title, "New Idea");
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

        let conflict =
            save_note_in(&mut active, &created.path, "changed", Some("wrong")).unwrap_err();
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
}

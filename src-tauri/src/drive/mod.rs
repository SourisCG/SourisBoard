mod error;
mod oauth;
mod settings;
mod sync;
mod tokens;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Serialize;
use souris_core::format_rfc3339_millis;
use souris_drive::{DriveClient, Manifest, OAuthClient, OAuthConfig, PkcePair, TokenSet};
use tauri::{AppHandle, Emitter, State};
use time::OffsetDateTime;

use crate::AppState;

use self::error::{DriveFailure, DRIVE_ERROR, MISSING_CLIENT_ID, NOT_CONNECTED, SYNC_IN_PROGRESS};
use self::oauth::{BrowserOpener, LoopbackListener, SystemBrowserOpener};
use self::settings::{validate_client_id, validate_selection_paths, DriveSettings, StoredConflict};
use self::sync::{
    ensure_app_root, resolve_conflict, run_sync, ConflictResolution, DriveRemote, ResolveInput,
    SyncEvents, SyncInput, SyncReport,
};
use self::tokens::{
    merge_refreshed_tokens, needs_refresh, KeyringTokenStore, TokenStore, DEFAULT_KEYCHAIN_ACCOUNT,
};

const EVENT_PROGRESS: &str = "drive://progress";
const EVENT_CONFLICT: &str = "drive://conflict";
const EVENT_DONE: &str = "drive://done";
const EVENT_ERROR: &str = "drive://error";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveSettingsDto {
    pub client_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveSelectionDto {
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConflictDto {
    pub path: String,
    pub conflict_path: String,
    pub reason: String,
}

impl From<StoredConflict> for ConflictDto {
    fn from(conflict: StoredConflict) -> Self {
        Self {
            path: conflict.path,
            conflict_path: conflict.conflict_path,
            reason: conflict.reason,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DriveStatusDto {
    pub connected: bool,
    pub email: Option<String>,
    pub quota_used: Option<u64>,
    pub quota_total: Option<u64>,
    pub last_sync_at: Option<String>,
    pub syncing: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    phase: String,
    path: Option<String>,
    done: usize,
    total: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConflictEvent {
    path: String,
    conflict_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DoneEvent {
    uploaded: u64,
    downloaded: u64,
    conflicts: u64,
    errors: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ErrorEvent {
    code: String,
    message: String,
}

struct AppEvents {
    app: AppHandle,
}

impl AppEvents {
    fn new(app: AppHandle) -> Self {
        Self { app }
    }

    fn done(&self, report: &SyncReport) {
        let _ = self.app.emit(
            EVENT_DONE,
            DoneEvent {
                uploaded: report.uploaded,
                downloaded: report.downloaded,
                conflicts: report.conflicts,
                errors: report.errors,
            },
        );
    }
}

impl SyncEvents for AppEvents {
    fn progress(&self, phase: &str, path: Option<&str>, done: usize, total: usize) {
        let _ = self.app.emit(
            EVENT_PROGRESS,
            ProgressEvent {
                phase: phase.to_owned(),
                path: path.map(str::to_owned),
                done,
                total,
            },
        );
    }

    fn conflict(&self, path: &str, conflict_path: &str) {
        let _ = self.app.emit(
            EVENT_CONFLICT,
            ConflictEvent {
                path: path.to_owned(),
                conflict_path: conflict_path.to_owned(),
            },
        );
    }

    fn error(&self, code: &str, message: &str) {
        let _ = self.app.emit(
            EVENT_ERROR,
            ErrorEvent {
                code: code.to_owned(),
                message: message.to_owned(),
            },
        );
    }
}

struct FlagGuard<'a> {
    flag: &'a AtomicBool,
}

impl<'a> FlagGuard<'a> {
    fn acquire(
        flag: &'a AtomicBool,
        busy_code: &'static str,
        message: &str,
    ) -> Result<Self, DriveFailure> {
        flag.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| DriveFailure::new(busy_code, message))?;
        Ok(Self { flag })
    }
}

impl Drop for FlagGuard<'_> {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::Release);
    }
}

pub(crate) struct DriveManager {
    config_dir: PathBuf,
    data_dir: PathBuf,
    settings: Mutex<DriveSettings>,
    tokens: Mutex<Option<TokenSet>>,
    token_store: Arc<dyn TokenStore>,
    oauth_active: AtomicBool,
    syncing: AtomicBool,
    last_error: Mutex<Option<String>>,
}

impl DriveManager {
    pub(crate) fn new(
        config_dir: impl AsRef<Path>,
        data_dir: impl AsRef<Path>,
        token_store: Arc<dyn TokenStore>,
    ) -> Self {
        let config_dir = config_dir.as_ref().to_path_buf();
        let settings = DriveSettings::load(&config_dir);
        Self {
            config_dir,
            data_dir: data_dir.as_ref().to_path_buf(),
            settings: Mutex::new(settings),
            tokens: Mutex::new(None),
            token_store,
            oauth_active: AtomicBool::new(false),
            syncing: AtomicBool::new(false),
            last_error: Mutex::new(None),
        }
    }

    pub(crate) fn with_keyring(config_dir: impl AsRef<Path>, data_dir: impl AsRef<Path>) -> Self {
        Self::new(config_dir, data_dir, Arc::new(KeyringTokenStore))
    }

    pub(crate) fn hydrate(&self) {
        if let Err(error) = self.load_tokens() {
            eprintln!("failed to load Drive credentials: {}", error.code);
            self.set_last_error(Some(error.code));
        }
    }

    fn settings_guard(&self) -> Result<MutexGuard<'_, DriveSettings>, DriveFailure> {
        self.settings
            .lock()
            .map_err(|_| DriveFailure::io("Drive settings lock poisoned"))
    }

    fn settings_snapshot(&self) -> DriveSettings {
        self.settings_guard()
            .map(|settings| settings.clone())
            .unwrap_or_default()
    }

    fn mutate_settings<R>(
        &self,
        operation: impl FnOnce(&mut DriveSettings) -> R,
    ) -> Result<R, DriveFailure> {
        let mut guard = self.settings_guard()?;
        let result = operation(&mut guard);
        let snapshot = guard.clone();
        drop(guard);
        snapshot.save(&self.config_dir)?;
        Ok(result)
    }

    fn set_last_error(&self, code: Option<&str>) {
        if let Ok(mut guard) = self.last_error.lock() {
            *guard = code.map(str::to_owned);
        }
    }

    fn load_tokens(&self) -> Result<Option<TokenSet>, DriveFailure> {
        if let Some(tokens) = self
            .tokens
            .lock()
            .map_err(|_| DriveFailure::io("Drive token lock poisoned"))?
            .clone()
        {
            return Ok(Some(tokens));
        }
        let Some(account) = self.settings_snapshot().account else {
            return Ok(None);
        };
        let Some(tokens) = self.token_store.load(&account)? else {
            return Ok(None);
        };
        let mut guard = self
            .tokens
            .lock()
            .map_err(|_| DriveFailure::io("Drive token lock poisoned"))?;
        *guard = Some(tokens.clone());
        Ok(Some(tokens))
    }

    async fn access_token(&self, force_refresh: bool) -> Result<TokenSet, DriveFailure> {
        let settings = self.settings_snapshot();
        let tokens = self
            .load_tokens()?
            .ok_or_else(|| DriveFailure::new(NOT_CONNECTED, "Google Drive is not connected"))?;
        let now = OffsetDateTime::now_utc();
        if !force_refresh && !needs_refresh(&tokens, now) {
            return Ok(tokens);
        }
        let refresh_token = tokens.refresh_token.clone().ok_or_else(|| {
            DriveFailure::new(
                error::TOKEN_EXPIRED,
                "the Google Drive token expired and no refresh token is available",
            )
        })?;
        let client_id = settings
            .client_id
            .clone()
            .filter(|client_id| !client_id.trim().is_empty())
            .ok_or_else(|| {
                DriveFailure::new(MISSING_CLIENT_ID, "no Google OAuth client id is configured")
            })?;
        let oauth = OAuthClient::new(OAuthConfig::google(client_id));
        let refreshed = oauth
            .refresh(&refresh_token)
            .await
            .map_err(DriveFailure::from_oauth_refresh)?;
        let merged = merge_refreshed_tokens(&tokens, refreshed);
        let account = settings
            .account
            .clone()
            .unwrap_or_else(|| DEFAULT_KEYCHAIN_ACCOUNT.to_owned());
        self.token_store.save(&account, &merged)?;
        *self
            .tokens
            .lock()
            .map_err(|_| DriveFailure::io("Drive token lock poisoned"))? = Some(merged.clone());
        Ok(merged)
    }

    pub(crate) fn status(&self) -> DriveStatusDto {
        let connected = match self.load_tokens() {
            Ok(Some(_)) => true,
            Ok(None) => false,
            Err(error) => {
                self.set_last_error(Some(error.code));
                false
            }
        };
        let settings = self.settings_snapshot();
        let error = self
            .last_error
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or(None);
        DriveStatusDto {
            connected,
            email: settings.email,
            quota_used: settings.quota_used,
            quota_total: settings.quota_total,
            last_sync_at: settings.last_sync_at,
            syncing: self.syncing.load(Ordering::Acquire),
            error,
        }
    }

    pub(crate) fn client_id(&self) -> Option<String> {
        self.settings_snapshot().client_id
    }

    pub(crate) fn set_client_id(&self, value: &str) -> Result<(), DriveFailure> {
        let client_id = validate_client_id(value)?;
        self.mutate_settings(|settings| settings.client_id = Some(client_id))?;
        Ok(())
    }

    pub(crate) fn selection(&self) -> DriveSelectionDto {
        DriveSelectionDto {
            paths: self.settings_snapshot().selection_paths(),
        }
    }

    pub(crate) fn set_selection(
        &self,
        paths: &[String],
    ) -> Result<DriveSelectionDto, DriveFailure> {
        let paths = validate_selection_paths(paths)?;
        self.mutate_settings(|settings| settings.selection = Some(paths.clone()))?;
        Ok(DriveSelectionDto { paths })
    }

    pub(crate) fn conflicts(&self) -> Vec<ConflictDto> {
        self.settings_snapshot()
            .conflicts
            .into_iter()
            .map(ConflictDto::from)
            .collect()
    }

    pub(crate) async fn connect(
        &self,
        opener: &dyn BrowserOpener,
    ) -> Result<DriveStatusDto, DriveFailure> {
        let client_id = self
            .client_id()
            .filter(|client_id| !client_id.trim().is_empty())
            .ok_or_else(|| {
                DriveFailure::new(MISSING_CLIENT_ID, "set a Google OAuth client id first")
            })?;
        let _guard = FlagGuard::acquire(
            &self.oauth_active,
            DRIVE_ERROR,
            "a Google authorization is already in progress",
        )?;
        let listener = LoopbackListener::bind()?;
        let redirect_uri = listener.redirect_uri();
        let pkce = PkcePair::generate();
        let state = oauth::random_state();
        let authorize_url = oauth::authorization_url(&client_id, &redirect_uri, &state, &pkce)?;
        opener
            .open(authorize_url.as_str())
            .map_err(|error| DriveFailure::new(error::OAUTH_CANCELLED, error))?;

        let expected_state = state.clone();
        let code = tauri::async_runtime::spawn_blocking(move || {
            listener.wait_for_code(&expected_state, oauth::default_callback_timeout())
        })
        .await
        .map_err(|error| {
            DriveFailure::io(format!("the Google authorization task failed: {error}"))
        })??;

        let oauth_client = OAuthClient::new(OAuthConfig::google(client_id));
        let tokens = oauth_client
            .exchange_code(&code, pkce.verifier(), &redirect_uri)
            .await
            .map_err(DriveFailure::from_oauth_exchange)?;
        let client = DriveClient::new(tokens.access_token.clone());
        let mut status_error: Option<&'static str> = None;
        let (account, email, quota_used, quota_total) = match client.about_storage().await {
            Ok(about) => {
                let email = about
                    .user
                    .as_ref()
                    .and_then(|user| user.email_address.clone());
                let quota_used = about
                    .storage_quota
                    .usage
                    .as_deref()
                    .and_then(|value| value.parse().ok());
                let quota_total = about
                    .storage_quota
                    .limit
                    .as_deref()
                    .and_then(|value| value.parse().ok());
                let account = email
                    .clone()
                    .unwrap_or_else(|| DEFAULT_KEYCHAIN_ACCOUNT.to_owned());
                (account, email, quota_used, quota_total)
            }
            Err(error) => {
                let failure = DriveFailure::from_drive(error);
                status_error = Some(failure.code);
                (DEFAULT_KEYCHAIN_ACCOUNT.to_owned(), None, None, None)
            }
        };
        let root_folder_id = match ensure_app_root(
            &client,
            self.settings_snapshot().root_folder_id.as_deref(),
        )
        .await
        {
            Ok(id) => Some(id),
            Err(error) => {
                status_error.get_or_insert(error.code);
                None
            }
        };
        self.token_store.save(&account, &tokens)?;
        *self
            .tokens
            .lock()
            .map_err(|_| DriveFailure::io("Drive token lock poisoned"))? = Some(tokens);
        self.mutate_settings(|settings| {
            settings.account = Some(account);
            settings.email = email;
            settings.quota_used = quota_used;
            settings.quota_total = quota_total;
            if root_folder_id.is_some() {
                settings.root_folder_id = root_folder_id;
            }
        })?;
        self.set_last_error(status_error);
        Ok(self.status())
    }

    pub(crate) fn disconnect(&self) -> Result<(), DriveFailure> {
        let settings = self.settings_snapshot();
        let account = settings
            .account
            .unwrap_or_else(|| DEFAULT_KEYCHAIN_ACCOUNT.to_owned());
        self.token_store.delete(&account)?;
        if account != DEFAULT_KEYCHAIN_ACCOUNT {
            self.token_store.delete(DEFAULT_KEYCHAIN_ACCOUNT).ok();
        }
        *self
            .tokens
            .lock()
            .map_err(|_| DriveFailure::io("Drive token lock poisoned"))? = None;
        self.mutate_settings(|settings| {
            settings.account = None;
            settings.email = None;
            settings.quota_used = None;
            settings.quota_total = None;
        })?;
        self.set_last_error(None);
        Ok(())
    }

    fn manifest_path(&self, vault_id: &str) -> PathBuf {
        let safe_id: String = vault_id
            .chars()
            .map(|character| {
                if character.is_ascii_alphanumeric() || matches!(character, '-' | '_') {
                    character
                } else {
                    '_'
                }
            })
            .collect();
        self.data_dir
            .join("drive")
            .join(format!("{safe_id}.sqlite3"))
    }

    async fn ensure_client(&self) -> Result<(DriveClient, String, DriveSettings), DriveFailure> {
        let settings = self.settings_snapshot();
        let tokens = self.access_token(false).await?;
        let client = DriveClient::new(tokens.access_token);
        let root_id = ensure_app_root(&client, settings.root_folder_id.as_deref()).await?;
        if settings.root_folder_id.as_deref() != Some(root_id.as_str()) {
            self.mutate_settings(|settings| {
                settings.root_folder_id = Some(root_id.clone());
            })?;
        }
        Ok((client, root_id, settings))
    }

    pub(crate) async fn sync_now(
        &self,
        app: AppHandle,
        vault_root: PathBuf,
        vault_id: String,
    ) -> Result<DriveStatusDto, DriveFailure> {
        let _guard = FlagGuard::acquire(
            &self.syncing,
            SYNC_IN_PROGRESS,
            "a Drive sync is already running",
        )?;
        let events = AppEvents::new(app);
        let result = self.sync_inner(&events, vault_root, &vault_id).await;
        match result {
            Ok(report) => {
                if let Err(error) = self.persist_report(&report, &vault_id).await {
                    self.set_last_error(Some(error.code));
                    events.error(error.code, &error.message);
                    return Err(error);
                }
                let error = report.last_error_code;
                self.set_last_error(error);
                if report.errors > 0 {
                    let message = format!("{} Drive item(s) could not be synced", report.errors);
                    events.error(DRIVE_ERROR, &message);
                }
                events.done(&report);
                Ok(self.status())
            }
            Err(error) => {
                self.set_last_error(Some(error.code));
                events.error(error.code, &error.message);
                Err(error)
            }
        }
    }

    async fn sync_inner(
        &self,
        events: &dyn SyncEvents,
        vault_root: PathBuf,
        vault_id: &str,
    ) -> Result<SyncReport, DriveFailure> {
        self.load_tokens()?
            .ok_or_else(|| DriveFailure::new(NOT_CONNECTED, "Google Drive is not connected"))?;
        let settings = self.settings_snapshot();
        let selection = settings.sync_selection();
        if selection.roots.is_empty() {
            return Ok(SyncReport::default());
        }
        let (client, root_id, _settings) = self.ensure_client().await?;
        let bases = load_bases(self.manifest_path(vault_id)).await?;
        let remote = DriveRemote::new(client);
        let report = run_sync(
            &remote,
            events,
            SyncInput {
                vault_root: &vault_root,
                selection: &selection,
                root_id: &root_id,
                bases: &bases,
                existing_conflicts: &settings.conflicts,
                now_ms: Manifest::now_ms(),
            },
        )
        .await?;
        Ok(report)
    }

    async fn persist_report(
        &self,
        report: &SyncReport,
        vault_id: &str,
    ) -> Result<(), DriveFailure> {
        let manifest_path = self.manifest_path(vault_id);
        let new_conflicts = report.new_conflicts.clone();
        let report = report.clone();
        tauri::async_runtime::spawn_blocking(move || apply_manifest(&manifest_path, &report))
            .await
            .map_err(|error| DriveFailure::io(format!("Drive manifest task failed: {error}")))??;
        self.mutate_settings(|settings| {
            settings.upsert_conflicts(new_conflicts);
            settings.last_sync_at = Some(format_rfc3339_millis(&OffsetDateTime::now_utc()));
        })?;
        Ok(())
    }

    pub(crate) async fn resolve(
        &self,
        app: AppHandle,
        vault_root: PathBuf,
        vault_id: String,
        path: String,
        resolution: Option<String>,
    ) -> Result<Vec<ConflictDto>, DriveFailure> {
        let resolution = ConflictResolution::parse(resolution.as_deref())?;
        let _guard = FlagGuard::acquire(
            &self.syncing,
            SYNC_IN_PROGRESS,
            "a Drive sync is already running",
        )?;
        let events = AppEvents::new(app);
        let result = async {
            let Some(normalized) = souris_drive::normalize_relative_path(&path) else {
                return Err(DriveFailure::new(
                    error::CONTENT_CONFLICT,
                    "invalid conflict path",
                ));
            };
            let conflict = self
                .settings_snapshot()
                .conflict(&normalized)
                .cloned()
                .ok_or_else(|| {
                    DriveFailure::new(
                        error::CONTENT_CONFLICT,
                        "no stored conflict matches that path",
                    )
                })?;
            let (client, root_id, _settings) = self.ensure_client().await?;
            let remote = DriveRemote::new(client);
            let report = resolve_conflict(
                &remote,
                ResolveInput {
                    vault_root: &vault_root,
                    root_id: &root_id,
                    conflict: &conflict,
                    resolution,
                    now_ms: Manifest::now_ms(),
                },
            )
            .await?;
            self.persist_report(&report, &vault_id).await?;
            self.mutate_settings(|settings| {
                settings.remove_conflict(&conflict.path);
            })?;
            events.done(&report);
            Ok::<(), DriveFailure>(())
        }
        .await;
        match result {
            Ok(()) => Ok(self.conflicts()),
            Err(error) => {
                self.set_last_error(Some(error.code));
                events.error(error.code, &error.message);
                Err(error)
            }
        }
    }
}

async fn load_bases(
    path: PathBuf,
) -> Result<BTreeMap<String, souris_drive::BaseState>, DriveFailure> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            DriveFailure::io(format!(
                "failed to create the Drive data directory: {error}"
            ))
        })?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let manifest = Manifest::open(&path).map_err(manifest_failure)?;
        let bases = manifest
            .list_bases()
            .map_err(manifest_failure)?
            .into_iter()
            .collect();
        Ok(bases)
    })
    .await
    .map_err(|error| DriveFailure::io(format!("Drive manifest task failed: {error}")))?
}

fn apply_manifest(path: &Path, report: &SyncReport) -> Result<(), DriveFailure> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            DriveFailure::io(format!(
                "failed to create the Drive data directory: {error}"
            ))
        })?;
    }
    let manifest = Manifest::open(path).map_err(manifest_failure)?;
    let updated_at = Manifest::now_ms();
    for put in &report.base_puts {
        manifest
            .put_base(&put.path, &put.base, put.remote_id.as_deref(), updated_at)
            .map_err(manifest_failure)?;
        manifest
            .remove_tombstone(&put.path)
            .map_err(manifest_failure)?;
    }
    for path in &report.base_removes {
        manifest.remove_base(path).map_err(manifest_failure)?;
    }
    for tombstone in &report.tombstones {
        manifest
            .put_tombstone(tombstone)
            .map_err(manifest_failure)?;
    }
    Ok(())
}

fn manifest_failure(error: souris_drive::ManifestError) -> DriveFailure {
    DriveFailure::new(error::IO_ERROR, error.to_string())
}

#[tauri::command]
pub(crate) fn drive_get_settings(state: State<'_, AppState>) -> Result<DriveSettingsDto, String> {
    Ok(DriveSettingsDto {
        client_id: state.drive.client_id(),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) fn drive_set_client_id(
    client_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .drive
        .set_client_id(&client_id)
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) async fn drive_connect(state: State<'_, AppState>) -> Result<DriveStatusDto, String> {
    state
        .drive
        .connect(&SystemBrowserOpener)
        .await
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) fn drive_disconnect(state: State<'_, AppState>) -> Result<(), String> {
    state
        .drive
        .disconnect()
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) fn drive_status(state: State<'_, AppState>) -> Result<DriveStatusDto, String> {
    Ok(state.drive.status())
}

#[tauri::command]
pub(crate) fn drive_get_selection(state: State<'_, AppState>) -> Result<DriveSelectionDto, String> {
    Ok(state.drive.selection())
}

#[tauri::command]
pub(crate) fn drive_set_selection(
    paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<DriveSelectionDto, String> {
    state
        .drive
        .set_selection(&paths)
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) async fn drive_sync_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DriveStatusDto, String> {
    let manager = state.drive.clone();
    let (vault_root, vault_id) = {
        let active = state
            .lock_active()
            .map_err(|_| error::IO_ERROR.to_owned())?;
        let active = active.as_ref().ok_or_else(|| error::IO_ERROR.to_owned())?;
        (
            active.vault.path().to_path_buf(),
            active.vault.id().to_owned(),
        )
    };
    manager
        .sync_now(app, vault_root, vault_id)
        .await
        .map_err(|error| error.code.to_owned())
}

#[tauri::command]
pub(crate) fn drive_get_conflicts(state: State<'_, AppState>) -> Result<Vec<ConflictDto>, String> {
    Ok(state.drive.conflicts())
}

#[tauri::command]
pub(crate) async fn drive_resolve_conflict(
    app: AppHandle,
    path: String,
    resolution: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<ConflictDto>, String> {
    let manager = state.drive.clone();
    let (vault_root, vault_id) = {
        let active = state
            .lock_active()
            .map_err(|_| error::IO_ERROR.to_owned())?;
        let active = active.as_ref().ok_or_else(|| error::IO_ERROR.to_owned())?;
        (
            active.vault.path().to_path_buf(),
            active.vault.id().to_owned(),
        )
    };
    manager
        .resolve(app, vault_root, vault_id, path, resolution)
        .await
        .map_err(|error| error.code.to_owned())
}

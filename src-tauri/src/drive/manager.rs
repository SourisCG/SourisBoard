use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use souris_core::{default_vault_path, format_rfc3339_millis};
use souris_drive::{DriveClient, Manifest, PkcePair, TokenSet};
use tauri::AppHandle;
use time::OffsetDateTime;

use crate::state::path_string;

use super::credentials::{
    validate_custom_client, ClientCredentialStore, KeyringClientCredentialStore,
};
use super::dto::{
    AppEvents, ConflictDto, DriveRemoteVaultDto, DriveSelectionDto, DriveSettingsDto,
    DriveStatusDto, DriveSyncPreviewDto, DriveSyncPreviewItemDto, DriveVaultSyncDto,
};
use super::error::{
    self, DriveFailure, DRIVE_ERROR, MISSING_CLIENT_ID, MISSING_CLIENT_SECRET, NOT_CONNECTED,
    SYNC_IN_PROGRESS, VAULT_SYNC_NOT_ENABLED,
};
use super::fs_safe;
use super::oauth::{self, BrowserOpener, LoopbackListener};
use super::settings::{sanitize_vault_folder_name, validate_selection_paths, DriveSettings};
use super::sync::{
    download_single_file, ensure_app_root, ensure_vault_root, find_app_root, find_vault_root,
    list_remote_vault_folders, preview_sync, preview_sync_with_listing, resolve_conflict,
    run_sync_with_mode, ConflictResolution, DriveRemote, RemoteListing, ResolveInput, SyncEvents,
    SyncInput, SyncMode, SyncReport, APP_FOLDER_NAME, MAX_SYNC_TRANSFER_BYTES, MAX_TRANSFER_BYTES,
};
use super::tokens::{
    merge_refreshed_tokens, needs_refresh, KeyringTokenStore, TokenStore, DEFAULT_KEYCHAIN_ACCOUNT,
};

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
    credential_store: Arc<dyn ClientCredentialStore>,
    oauth_active: AtomicBool,
    syncing: AtomicBool,
    last_error: Mutex<Option<String>>,
}

impl DriveManager {
    pub(crate) fn new(
        config_dir: impl AsRef<Path>,
        data_dir: impl AsRef<Path>,
        token_store: Arc<dyn TokenStore>,
        credential_store: Arc<dyn ClientCredentialStore>,
    ) -> Self {
        let config_dir = config_dir.as_ref().to_path_buf();
        let settings = DriveSettings::load(&config_dir);
        Self {
            config_dir,
            data_dir: data_dir.as_ref().to_path_buf(),
            settings: Mutex::new(settings),
            tokens: Mutex::new(None),
            token_store,
            credential_store,
            oauth_active: AtomicBool::new(false),
            syncing: AtomicBool::new(false),
            last_error: Mutex::new(None),
        }
    }

    pub(crate) fn with_keyring(config_dir: impl AsRef<Path>, data_dir: impl AsRef<Path>) -> Self {
        Self::new(
            config_dir,
            data_dir,
            Arc::new(KeyringTokenStore),
            Arc::new(KeyringClientCredentialStore),
        )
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
        let (client_id, client_secret) = self.oauth_credentials()?;
        let oauth = oauth::oauth_client(client_id, Some(client_secret.as_str()));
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

    fn oauth_credentials(&self) -> Result<(String, String), DriveFailure> {
        if let Some(custom) = self.credential_store.load()? {
            return Ok((custom.client_id, custom.client_secret));
        }

        let legacy_client_id = self
            .settings_snapshot()
            .client_id
            .filter(|client_id| !client_id.trim().is_empty());
        if let Some(client_id) = legacy_client_id {
            let client_secret = oauth::default_google_client_secret().ok_or_else(|| {
                DriveFailure::new(
                    MISSING_CLIENT_SECRET,
                    "no Google OAuth client secret is configured for this build",
                )
            })?;
            return Ok((client_id, client_secret));
        }

        let client_id = oauth::default_google_client_id().ok_or_else(|| {
            DriveFailure::new(MISSING_CLIENT_ID, "no Google OAuth client id is configured")
        })?;
        let client_secret = oauth::default_google_client_secret().ok_or_else(|| {
            DriveFailure::new(
                MISSING_CLIENT_SECRET,
                "no Google OAuth client secret is configured for this build",
            )
        })?;
        Ok((client_id, client_secret))
    }

    pub(crate) fn client_settings(&self) -> Result<DriveSettingsDto, DriveFailure> {
        let custom_client = self.credential_store.load()?.is_some();
        let legacy_client = self
            .settings_snapshot()
            .client_id
            .filter(|client_id| !client_id.trim().is_empty())
            .is_some()
            && oauth::default_google_client_secret().is_some();
        let builtin_client = oauth::default_google_client_id().is_some()
            && oauth::default_google_client_secret().is_some();
        Ok(DriveSettingsDto {
            client_configured: custom_client || legacy_client || builtin_client,
            custom_client,
        })
    }

    pub(crate) fn set_custom_client(
        &self,
        client_id: &str,
        client_secret: &str,
    ) -> Result<(), DriveFailure> {
        let credentials = validate_custom_client(client_id, client_secret)?;
        self.disconnect_local()?;
        self.credential_store.save(&credentials)?;
        self.mutate_settings(|settings| settings.client_id = None)?;
        Ok(())
    }

    pub(crate) fn clear_custom_client(&self) -> Result<(), DriveFailure> {
        self.disconnect_local()?;
        self.credential_store.delete()?;
        self.mutate_settings(|settings| settings.client_id = None)?;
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
        let (client_id, client_secret) = self.oauth_credentials()?;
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
        let pending = tauri::async_runtime::spawn_blocking(move || {
            listener.wait_for_code(&expected_state, oauth::default_callback_timeout())
        })
        .await
        .map_err(|error| {
            DriveFailure::io(format!("the Google authorization task failed: {error}"))
        })??;

        let result = async {
            let code = pending.code().to_owned();
            let oauth_client = oauth::oauth_client(client_id, Some(client_secret.as_str()));
            let tokens = oauth_client
                .exchange_code(&code, pkce.verifier(), &redirect_uri)
                .await
                .map_err(DriveFailure::from_oauth_exchange)?;
            let client = DriveClient::new(tokens.access_token.clone());
            let mut status_error: Option<&'static str> = None;
            let mut account_known = true;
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
                    account_known = false;
                    (DEFAULT_KEYCHAIN_ACCOUNT.to_owned(), None, None, None)
                }
            };
            let previous = self.settings_snapshot();
            let same_account =
                account_known && previous.account.as_deref() == Some(account.as_str());
            let current_root = if same_account {
                previous.root_folder_id.clone()
            } else {
                None
            };
            self.token_store.save(&account, &tokens)?;
            *self
                .tokens
                .lock()
                .map_err(|_| DriveFailure::io("Drive token lock poisoned"))? = Some(tokens);
            self.mutate_settings(|settings| {
                if !account_known {
                    settings.conflicts.clear();
                    settings.selection = None;
                    settings.last_sync_at = None;
                    settings.vault_syncs.clear();
                }
                settings.prepare_connect(&account);
                settings.account = Some(account);
                settings.email = email;
                settings.quota_used = quota_used;
                settings.quota_total = quota_total;
                settings.root_folder_id = current_root;
            })?;
            self.set_last_error(status_error);
            Ok::<DriveStatusDto, DriveFailure>(self.status())
        }
        .await;

        match result {
            Ok(status) => {
                pending.finish_success();
                Ok(status)
            }
            Err(error) => {
                pending.finish_error(error.code);
                Err(error)
            }
        }
    }

    pub(crate) async fn disconnect(&self) -> Result<(), DriveFailure> {
        let token = self.load_tokens().ok().flatten().and_then(|tokens| {
            tokens
                .refresh_token
                .clone()
                .or_else(|| Some(tokens.access_token.clone()))
                .filter(|token| !token.trim().is_empty())
        });
        if let Some(token) = token {
            if let Ok((client_id, client_secret)) = self.oauth_credentials() {
                let oauth = oauth::oauth_client(client_id, Some(client_secret.as_str()));
                if let Err(error) = oauth.revoke_token(&token).await {
                    eprintln!("failed to revoke the Google Drive token ({})", error.code());
                }
            }
        }
        self.disconnect_local()
    }

    pub(crate) fn disconnect_local(&self) -> Result<(), DriveFailure> {
        let settings = self.settings_snapshot();
        let account = settings
            .account
            .clone()
            .unwrap_or_else(|| DEFAULT_KEYCHAIN_ACCOUNT.to_owned());
        let mut first_error = None;
        if let Err(error) = self.token_store.delete(&account) {
            first_error = Some(error);
        }
        if account != DEFAULT_KEYCHAIN_ACCOUNT {
            if let Err(error) = self.token_store.delete(DEFAULT_KEYCHAIN_ACCOUNT) {
                first_error.get_or_insert(error);
            }
        }
        match self.tokens.lock() {
            Ok(mut guard) => *guard = None,
            Err(_) => {
                first_error.get_or_insert_with(|| DriveFailure::io("Drive token lock poisoned"));
            }
        }
        if let Err(error) = self.mutate_settings(|settings| settings.clear_account_scope()) {
            first_error.get_or_insert(error);
        }
        self.set_last_error(None);
        match first_error {
            Some(error) => Err(error),
            None => Ok(()),
        }
    }

    fn manifest_path(&self, vault_id: &str) -> Result<PathBuf, DriveFailure> {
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
        let directory = self.data_dir.join("drive");
        fs_safe::ensure_private_dir(&directory)?;
        let path = directory.join(format!("{safe_id}.sqlite3"));
        fs_safe::secure_existing_file(&path)?;
        Ok(path)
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

    pub(crate) fn vault_sync_status(
        &self,
        vault_id: &str,
        vault_name: &str,
        vault_path: &str,
    ) -> DriveVaultSyncDto {
        let settings = self.settings_snapshot();
        let folder_name = sanitize_vault_folder_name(vault_name);
        DriveVaultSyncDto {
            vault_id: vault_id.to_owned(),
            vault_name: vault_name.to_owned(),
            vault_path: vault_path.to_owned(),
            enabled: settings.is_vault_sync_enabled(vault_id),
            remote_folder_path: format!("{APP_FOLDER_NAME}/{folder_name}"),
        }
    }

    pub(crate) fn set_vault_sync(
        &self,
        vault_id: &str,
        vault_name: &str,
        vault_path: &str,
        enabled: bool,
    ) -> Result<DriveVaultSyncDto, DriveFailure> {
        self.mutate_settings(|settings| {
            settings.set_vault_sync(vault_id, enabled);
        })?;
        Ok(self.vault_sync_status(vault_id, vault_name, vault_path))
    }

    pub(crate) async fn sync_now(
        &self,
        app: AppHandle,
        vault_root: PathBuf,
        vault_id: String,
        vault_name: String,
    ) -> Result<(DriveStatusDto, SyncReport), DriveFailure> {
        self.sync_with_mode(app, vault_root, vault_id, vault_name, SyncMode::Both)
            .await
    }

    pub(crate) async fn sync_with_mode(
        &self,
        app: AppHandle,
        vault_root: PathBuf,
        vault_id: String,
        vault_name: String,
        mode: SyncMode,
    ) -> Result<(DriveStatusDto, SyncReport), DriveFailure> {
        let _guard = FlagGuard::acquire(
            &self.syncing,
            SYNC_IN_PROGRESS,
            "a Drive sync is already running",
        )?;
        let events = AppEvents::new(app);
        let result = self
            .sync_inner(&events, vault_root, &vault_id, &vault_name, mode)
            .await;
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
                Ok((self.status(), report))
            }
            Err(error) => {
                self.set_last_error(Some(error.code));
                events.error(error.code, &error.message);
                Err(error)
            }
        }
    }

    pub(crate) async fn preview_sync(
        &self,
        vault_root: PathBuf,
        vault_id: String,
        vault_name: String,
    ) -> Result<DriveSyncPreviewDto, DriveFailure> {
        self.load_tokens()?
            .ok_or_else(|| DriveFailure::new(NOT_CONNECTED, "Google Drive is not connected"))?;
        let settings = self.settings_snapshot();
        if !settings.is_vault_sync_enabled(&vault_id) {
            return Err(DriveFailure::new(
                VAULT_SYNC_NOT_ENABLED,
                "Google Drive sync has not been enabled for this vault",
            ));
        }
        let selection = settings.sync_selection();
        if selection.roots.is_empty() {
            return Ok(DriveSyncPreviewDto {
                incoming: 0,
                outgoing: 0,
                conflicts: 0,
                items: Vec::new(),
            });
        }
        let tokens = self.access_token(false).await?;
        let client = DriveClient::new(tokens.access_token);
        let bases = load_bases(self.manifest_path(&vault_id)?).await?;
        let app_root_id = find_app_root(&client, settings.root_folder_id.as_deref()).await?;
        let vault_folder_id = match app_root_id.as_deref() {
            Some(root_id) => {
                let folder_name = sanitize_vault_folder_name(&vault_name);
                find_vault_root(
                    &client,
                    root_id,
                    &folder_name,
                    settings.vault_folder_id(&vault_id),
                )
                .await?
            }
            None => None,
        };
        let input = SyncInput {
            vault_root: &vault_root,
            selection: &selection,
            root_id: vault_folder_id.as_deref().unwrap_or(""),
            bases: &bases,
            existing_conflicts: &settings.conflicts,
            now_ms: Manifest::now_ms(),
            confirm_mass_deletion: false,
            max_transfer_bytes: MAX_TRANSFER_BYTES,
            max_sync_transfer_bytes: MAX_SYNC_TRANSFER_BYTES,
        };
        let preview = match vault_folder_id {
            Some(_) => {
                let remote = DriveRemote::new(client);
                preview_sync(&remote, input).await?
            }
            None => preview_sync_with_listing(RemoteListing::default(), &input)?,
        };
        Ok(DriveSyncPreviewDto {
            incoming: preview.incoming,
            outgoing: preview.outgoing,
            conflicts: preview.conflicts,
            items: preview
                .items
                .into_iter()
                .map(|item| DriveSyncPreviewItemDto {
                    path: item.path,
                    direction: item.direction.to_owned(),
                    modified_ms: item.modified_ms,
                    size: item.size,
                })
                .collect(),
        })
    }

    pub(crate) async fn download_file(
        &self,
        app: AppHandle,
        vault_root: PathBuf,
        vault_id: String,
        vault_name: String,
        path: String,
    ) -> Result<(DriveStatusDto, SyncReport), DriveFailure> {
        let _guard = FlagGuard::acquire(
            &self.syncing,
            SYNC_IN_PROGRESS,
            "a Drive sync is already running",
        )?;
        let events = AppEvents::new(app);
        let result = async {
            self.load_tokens()?
                .ok_or_else(|| DriveFailure::new(NOT_CONNECTED, "Google Drive is not connected"))?;
            let settings = self.settings_snapshot();
            if !settings.is_vault_sync_enabled(&vault_id) {
                return Err(DriveFailure::new(
                    VAULT_SYNC_NOT_ENABLED,
                    "Google Drive sync has not been enabled for this vault",
                ));
            }
            let selection = settings.sync_selection();
            let (client, app_root_id, settings) = self.ensure_client().await?;
            let folder_name = sanitize_vault_folder_name(&vault_name);
            let vault_folder_id = ensure_vault_root(
                &client,
                &app_root_id,
                &folder_name,
                settings.vault_folder_id(&vault_id),
            )
            .await?;
            let bases = load_bases(self.manifest_path(&vault_id)?).await?;
            let remote = DriveRemote::new(client);
            download_single_file(
                &remote,
                &events,
                SyncInput {
                    vault_root: &vault_root,
                    selection: &selection,
                    root_id: &vault_folder_id,
                    bases: &bases,
                    existing_conflicts: &settings.conflicts,
                    now_ms: Manifest::now_ms(),
                    confirm_mass_deletion: false,
                    max_transfer_bytes: MAX_TRANSFER_BYTES,
                    max_sync_transfer_bytes: MAX_SYNC_TRANSFER_BYTES,
                },
                &path,
            )
            .await
        }
        .await;

        match result {
            Ok(report) => {
                if let Err(error) = self.persist_report(&report, &vault_id).await {
                    self.set_last_error(Some(error.code));
                    events.error(error.code, &error.message);
                    return Err(error);
                }
                self.set_last_error(report.last_error_code);
                events.done(&report);
                Ok((self.status(), report))
            }
            Err(error) => {
                self.set_last_error(Some(error.code));
                events.error(error.code, &error.message);
                Err(error)
            }
        }
    }

    pub(crate) async fn list_remote_vaults(
        &self,
    ) -> Result<Vec<DriveRemoteVaultDto>, DriveFailure> {
        self.load_tokens()?
            .ok_or_else(|| DriveFailure::new(NOT_CONNECTED, "Google Drive is not connected"))?;
        let settings = self.settings_snapshot();
        let tokens = self.access_token(false).await?;
        let client = DriveClient::new(tokens.access_token);
        let Some(app_root_id) = find_app_root(&client, settings.root_folder_id.as_deref()).await?
        else {
            return Ok(Vec::new());
        };
        if settings.root_folder_id.as_deref() != Some(app_root_id.as_str()) {
            self.mutate_settings(|current| {
                current.root_folder_id = Some(app_root_id.clone());
            })?;
        }
        let folders = list_remote_vault_folders(&client, &app_root_id).await?;
        Ok(folders
            .into_iter()
            .map(|folder| {
                let linked_vault_id = settings
                    .vault_syncs
                    .iter()
                    .find(|(_, entry)| entry.folder_id.as_deref() == Some(folder.id.as_str()))
                    .map(|(vault_id, _)| vault_id.clone());
                let remote_folder_path = format!("{APP_FOLDER_NAME}/{}", folder.name);
                DriveRemoteVaultDto {
                    id: folder.id,
                    name: folder.name,
                    remote_folder_path,
                    modified_at: folder.modified_at,
                    linked_vault_id,
                }
            })
            .collect())
    }

    pub(crate) fn link_remote_vault(
        &self,
        vault_id: &str,
        folder_id: String,
        folder_name: String,
    ) -> Result<(), DriveFailure> {
        self.mutate_settings(|settings| {
            settings.set_vault_sync(vault_id, true);
            settings.set_vault_folder(vault_id, folder_id, folder_name);
        })
    }

    pub(crate) fn default_import_path(vault_name: &str) -> String {
        let base = default_vault_path();
        let folder_name = sanitize_vault_folder_name(vault_name);
        let candidate = if base.join(".sourisboard").join("vault.json").is_file() {
            base.parent()
                .map(|parent| parent.join(&folder_name))
                .unwrap_or_else(|| base.join(&folder_name))
        } else {
            base.join(&folder_name)
        };
        path_string(&candidate)
    }

    async fn sync_inner(
        &self,
        events: &dyn SyncEvents,
        vault_root: PathBuf,
        vault_id: &str,
        vault_name: &str,
        mode: SyncMode,
    ) -> Result<SyncReport, DriveFailure> {
        self.load_tokens()?
            .ok_or_else(|| DriveFailure::new(NOT_CONNECTED, "Google Drive is not connected"))?;
        let settings = self.settings_snapshot();
        if !settings.is_vault_sync_enabled(vault_id) {
            return Err(DriveFailure::new(
                VAULT_SYNC_NOT_ENABLED,
                "Google Drive sync has not been enabled for this vault",
            ));
        }
        let selection = settings.sync_selection();
        if selection.roots.is_empty() {
            return Ok(SyncReport::default());
        }
        let (client, app_root_id, settings) = self.ensure_client().await?;
        let folder_name = sanitize_vault_folder_name(vault_name);
        let vault_folder_id = ensure_vault_root(
            &client,
            &app_root_id,
            &folder_name,
            settings.vault_folder_id(vault_id),
        )
        .await?;
        if settings.vault_folder_id(vault_id) != Some(vault_folder_id.as_str()) {
            let folder_id_copy = vault_folder_id.clone();
            let folder_name_copy = folder_name.clone();
            self.mutate_settings(|settings| {
                settings.set_vault_folder(vault_id, folder_id_copy, folder_name_copy);
            })?;
        }
        let bases = load_bases(self.manifest_path(vault_id)?).await?;
        let remote = DriveRemote::new(client);
        let report = run_sync_with_mode(
            &remote,
            events,
            SyncInput {
                vault_root: &vault_root,
                selection: &selection,
                root_id: &vault_folder_id,
                bases: &bases,
                existing_conflicts: &settings.conflicts,
                now_ms: Manifest::now_ms(),
                confirm_mass_deletion: false,
                max_transfer_bytes: MAX_TRANSFER_BYTES,
                max_sync_transfer_bytes: MAX_SYNC_TRANSFER_BYTES,
            },
            mode,
        )
        .await?;
        Ok(report)
    }

    async fn persist_report(
        &self,
        report: &SyncReport,
        vault_id: &str,
    ) -> Result<(), DriveFailure> {
        let manifest_path = self.manifest_path(vault_id)?;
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
        vault_name: String,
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
            let (client, app_root_id, settings) = self.ensure_client().await?;
            let folder_name = sanitize_vault_folder_name(&vault_name);
            let root_id = ensure_vault_root(
                &client,
                &app_root_id,
                &folder_name,
                settings.vault_folder_id(&vault_id),
            )
            .await?;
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
    tauri::async_runtime::spawn_blocking(move || {
        let manifest = Manifest::open(&path).map_err(manifest_failure)?;
        fs_safe::secure_existing_file(&path)?;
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
    fs_safe::secure_existing_file(path)?;
    let manifest = Manifest::open(path).map_err(manifest_failure)?;
    fs_safe::secure_existing_file(path)?;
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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::Arc;

    use souris_drive::TokenSet;
    use tempfile::tempdir;

    use super::super::credentials::MemoryClientCredentialStore;
    use super::super::settings::{StoredConflict, DEFAULT_SELECTION};
    use super::super::tokens::{MemoryTokenStore, TokenStore};
    use super::*;

    #[cfg(unix)]
    #[test]
    fn manifest_directories_and_databases_are_private_and_not_symlinked() {
        use std::os::unix::fs::PermissionsExt as _;

        let config = tempdir().unwrap();
        let data = tempdir().unwrap();
        let store = Arc::new(MemoryTokenStore::default());
        let credentials = Arc::new(MemoryClientCredentialStore::default());
        let manager = DriveManager::new(config.path(), data.path(), store, credentials);
        let path = manager.manifest_path("vault-1").unwrap();
        let directory = path.parent().unwrap();
        assert_eq!(
            fs::metadata(directory).unwrap().permissions().mode() & 0o777,
            0o700
        );
        apply_manifest(&path, &SyncReport::default()).unwrap();
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );

        let outside = data.path().join("outside.sqlite3");
        fs::write(&outside, b"outside").unwrap();
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(&outside, &path).unwrap();
        assert!(manager.manifest_path("vault-1").is_err());
    }

    #[test]
    fn disconnect_clears_memory_disk_and_account_scoped_state() {
        let config = tempdir().unwrap();
        let data = tempdir().unwrap();
        let store = Arc::new(MemoryTokenStore::default());
        let credentials = Arc::new(MemoryClientCredentialStore::default());
        let tokens = TokenSet::bearer("access", Some("refresh".to_owned()), None, None);
        store.save("user@example.test", &tokens).unwrap();
        let manager = DriveManager::new(config.path(), data.path(), store.clone(), credentials);
        *manager.tokens.lock().unwrap() = Some(tokens.clone());
        manager
            .mutate_settings(|settings| {
                settings.account = Some("user@example.test".to_owned());
                settings.email = Some("user@example.test".to_owned());
                settings.root_folder_id = Some("stale-root".to_owned());
                settings.selection = Some(vec!["notes".to_owned()]);
                settings.conflicts = vec![StoredConflict {
                    path: "notes/a.md".to_owned(),
                    conflict_path: "notes/a (conflict 2026-12-09 123456).md".to_owned(),
                    reason: "both_modified".to_owned(),
                }];
            })
            .unwrap();

        manager.disconnect_local().unwrap();

        assert!(!store.contains("user@example.test"));
        assert!(manager.tokens.lock().unwrap().is_none());
        let settings = manager.settings_snapshot();
        assert_eq!(settings.account, None);
        assert_eq!(settings.root_folder_id, None);
        assert_eq!(settings.selection, None);
        assert!(settings.conflicts.is_empty());
        assert_eq!(
            manager.selection().paths,
            DEFAULT_SELECTION
                .iter()
                .map(|path| (*path).to_owned())
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn custom_oauth_client_is_stored_only_in_the_credential_store() {
        let config = tempdir().unwrap();
        let data = tempdir().unwrap();
        let store = Arc::new(MemoryTokenStore::default());
        let credentials = Arc::new(MemoryClientCredentialStore::default());
        let manager = DriveManager::new(
            config.path(),
            data.path(),
            store.clone(),
            credentials.clone(),
        );
        store
            .save(
                DEFAULT_KEYCHAIN_ACCOUNT,
                &TokenSet::bearer("access", Some("refresh".to_owned()), None, None),
            )
            .unwrap();

        manager
            .set_custom_client("custom-client", "custom-secret")
            .unwrap();

        assert!(credentials.contains());
        assert!(!store.contains(DEFAULT_KEYCHAIN_ACCOUNT));
        assert_eq!(
            manager.oauth_credentials().unwrap(),
            ("custom-client".to_owned(), "custom-secret".to_owned())
        );
        let settings = manager.client_settings().unwrap();
        assert!(settings.client_configured);
        assert!(settings.custom_client);

        let raw = fs::read_to_string(
            config
                .path()
                .join(super::super::settings::SETTINGS_FILE_NAME),
        )
        .unwrap_or_default();
        assert!(!raw.contains("custom-client"));
        assert!(!raw.contains("custom-secret"));

        manager.clear_custom_client().unwrap();
        assert!(!credentials.contains());
        assert!(!manager.client_settings().unwrap().custom_client);
    }

    #[test]
    fn default_import_path_uses_sanitized_vault_name() {
        let path = DriveManager::default_import_path("Work / Notes");
        assert!(path.ends_with("Work - Notes"));
    }
}

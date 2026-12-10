//! Minimal, testable Google Drive v3 client.
//!
//! The client intentionally accepts an access token instead of owning an OAuth
//! session. The host application owns token persistence and refresh, and can
//! swap the access token on an existing client after a refresh.

use std::fmt;
use std::time::Duration;

use rand::RngExt as _;
use reqwest::header::{ACCEPT, CONTENT_TYPE, RETRY_AFTER};
use reqwest::{Client, Method, Request, Response, StatusCode};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;
use url::Url;

/// Google Drive v3 metadata API root.
pub const DRIVE_API_BASE: &str = "https://www.googleapis.com/drive/v3";
/// Google Drive v3 upload API root.
pub const DRIVE_UPLOAD_BASE: &str = "https://www.googleapis.com/upload/drive/v3";
/// MIME type used for folders in Google Drive.
pub const FOLDER_MIME_TYPE: &str = "application/vnd.google-apps.folder";

const FILE_FIELDS: &str = "id,name,mimeType,md5Checksum,modifiedTime,parents,trashed,size,createdTime,webViewLink,explicitlyTrashed";
const FILE_INFO_FIELDS: &str =
    "id,name,mimeType,md5Checksum,modifiedTime,parents,trashed,size,ownedByMe";
const FILE_LIST_FIELDS: &str = "nextPageToken,incompleteSearch,files(id,name,mimeType,md5Checksum,modifiedTime,parents,trashed,size,createdTime,webViewLink,explicitlyTrashed)";
/// Default hard limit for [`DriveClient::download_file`].
pub const DEFAULT_DOWNLOAD_LIMIT: u64 = 64 * 1024 * 1024;
const CHANGE_FIELDS: &str = "nextPageToken,newStartPageToken,changes(changeType,fileId,removed,time,file(id,name,mimeType,md5Checksum,modifiedTime,parents,trashed,size,explicitlyTrashed))";

/// Injectable Drive endpoint roots.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DriveEndpoints {
    /// Metadata API root, without a trailing slash requirement.
    pub api_base: Url,
    /// Upload API root, without a trailing slash requirement.
    pub upload_base: Url,
}

impl Default for DriveEndpoints {
    fn default() -> Self {
        Self {
            api_base: Url::parse(DRIVE_API_BASE).expect("static Drive API URL is valid"),
            upload_base: Url::parse(DRIVE_UPLOAD_BASE).expect("static Drive upload URL is valid"),
        }
    }
}

impl DriveEndpoints {
    /// Builds endpoint roots from strings, validating both URLs.
    pub fn new(
        api_base: impl AsRef<str>,
        upload_base: impl AsRef<str>,
    ) -> Result<Self, DriveError> {
        let api_base = Url::parse(api_base.as_ref())
            .map_err(|error| DriveError::InvalidEndpoint(format!("api base: {error}")))?;
        let upload_base = Url::parse(upload_base.as_ref())
            .map_err(|error| DriveError::InvalidEndpoint(format!("upload base: {error}")))?;
        Ok(Self {
            api_base,
            upload_base,
        })
    }
}

/// Retry policy for idempotent Drive requests.
///
/// Retries are limited to `429` and `5xx`. Delay is exponential from
/// `base_delay`, capped at `max_delay`, and jittered downwards by up to
/// `jitter` (0.0–1.0). Supplying the jitter fraction separately makes the
/// policy deterministic and directly testable.
#[derive(Debug, Clone, PartialEq)]
pub struct RetryPolicy {
    /// Total attempts, including the first. Values below 1 behave as 1.
    pub max_attempts: u32,
    /// Delay after the first retryable response.
    pub base_delay: Duration,
    /// Upper bound for a single retry delay.
    pub max_delay: Duration,
    /// Fraction of the capped delay used as downward jitter.
    pub jitter: f64,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            max_attempts: 5,
            base_delay: Duration::from_millis(250),
            max_delay: Duration::from_secs(8),
            jitter: 0.25,
        }
    }
}

impl RetryPolicy {
    /// Creates a policy, clamping jitter to the valid range.
    pub fn new(max_attempts: u32, base_delay: Duration, max_delay: Duration, jitter: f64) -> Self {
        Self {
            max_attempts: max_attempts.max(1),
            base_delay,
            max_delay,
            jitter: jitter.clamp(0.0, 1.0),
        }
    }

    /// Returns whether a status is retryable under this crate's policy.
    pub fn is_retryable_status(status: StatusCode) -> bool {
        status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error()
    }

    /// Computes the delay after `attempt` (1-based) using a supplied jitter
    /// fraction in `[0, 1]`. The result is never above `max_delay`.
    pub fn delay_for(&self, attempt: u32, jitter_unit: f64) -> Duration {
        let exponent = attempt.saturating_sub(1);
        let factor = 2_u32.saturating_pow(exponent);
        let nominal = self.base_delay.saturating_mul(factor).min(self.max_delay);
        let jitter_unit = jitter_unit.clamp(0.0, 1.0);
        let low = nominal.mul_f64(1.0 - self.jitter);
        low + (nominal - low).mul_f64(jitter_unit)
    }
}

/// Parses a `Retry-After` delta-seconds header, capped by `cap`.
///
/// HTTP-date values are intentionally ignored; Drive uses delta-seconds.
pub fn parse_retry_after(value: &str, cap: Duration) -> Option<Duration> {
    let seconds = value.trim().parse::<u64>().ok()?;
    Some(Duration::from_secs(seconds).min(cap))
}

/// Stable Drive API error codes returned by [`DriveError::code`].
#[derive(Debug, thiserror::Error)]
pub enum DriveError {
    /// Transport error from reqwest.
    #[error("Drive request failed: {0}")]
    Http(#[from] reqwest::Error),
    /// The injected endpoint was not a usable absolute URL.
    #[error("invalid Drive endpoint: {0}")]
    InvalidEndpoint(String),
    /// Caller supplied an empty/invalid argument.
    #[error("invalid Drive argument: {0}")]
    InvalidArgument(String),
    /// `401 Unauthorized`.
    #[error("unauthorized{message}", message = format_message(.message))]
    Unauthorized {
        /// Safe server message, when the response contained one.
        message: Option<String>,
    },
    /// `403 Forbidden`.
    #[error("forbidden{message}", message = format_message(.message))]
    Forbidden {
        /// Safe server message, when the response contained one.
        message: Option<String>,
    },
    /// `404 Not Found` or `410 Gone`.
    #[error("not found{message}", message = format_message(.message))]
    NotFound {
        /// Safe server message, when the response contained one.
        message: Option<String>,
    },
    /// `429 Too Many Requests`.
    #[error("rate limited{message}", message = format_message(.message))]
    RateLimited {
        /// Safe server message, when the response contained one.
        message: Option<String>,
        /// Server-requested retry delay, if present.
        retry_after: Option<Duration>,
    },
    /// A `5xx` response after retries were exhausted.
    #[error("Drive server error {status}{message}", message = format_message(.message))]
    ServerError {
        /// HTTP status.
        status: u16,
        /// Safe server message, when the response contained one.
        message: Option<String>,
    },
    /// Any other non-success response.
    #[error("Drive rejected the request ({status}){message}", message = format_message(.message))]
    InvalidRequest {
        /// HTTP status.
        status: u16,
        /// Safe server message, when the response contained one.
        message: Option<String>,
    },
    /// The response body was not valid JSON or lacked required fields.
    #[error("invalid Drive response: {0}")]
    InvalidResponse(String),
    /// A streamed download exceeded the caller-supplied byte limit.
    #[error("Drive download exceeded the {limit} byte limit")]
    ContentTooLarge {
        /// Maximum number of bytes the caller allowed.
        limit: u64,
    },
}

fn format_message(message: &Option<String>) -> String {
    message
        .as_ref()
        .map(|value| format!(": {value}"))
        .unwrap_or_default()
}

impl DriveError {
    /// Stable, lower-snake-case code for UI/logging and retry decisions.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Http(_) => "http",
            Self::InvalidEndpoint(_) => "invalid_endpoint",
            Self::InvalidArgument(_) => "invalid_argument",
            Self::Unauthorized { .. } => "unauthorized",
            Self::Forbidden { .. } => "forbidden",
            Self::NotFound { .. } => "not_found",
            Self::RateLimited { .. } => "rate_limited",
            Self::ServerError { .. } => "server_error",
            Self::InvalidRequest { .. } => "invalid_request",
            Self::InvalidResponse(_) => "invalid_response",
            Self::ContentTooLarge { .. } => "content_too_large",
        }
    }

    /// Returns `true` for statuses that the retry policy considers transient.
    pub fn is_retryable(&self) -> bool {
        match self {
            Self::RateLimited { .. } => true,
            Self::ServerError { status, .. } => *status >= 500,
            _ => false,
        }
    }

    fn from_response(status: StatusCode, body: &[u8], retry_after: Option<Duration>) -> Self {
        let message = api_error_message(body);
        match status.as_u16() {
            401 => Self::Unauthorized { message },
            403 => Self::Forbidden { message },
            404 | 410 => Self::NotFound { message },
            429 => Self::RateLimited {
                message,
                retry_after,
            },
            500..=599 => Self::ServerError {
                status: status.as_u16(),
                message,
            },
            _ => Self::InvalidRequest {
                status: status.as_u16(),
                message,
            },
        }
    }
}

#[derive(Debug, Deserialize)]
struct ErrorEnvelope {
    error: ApiError,
}

#[derive(Debug, Deserialize)]
struct ApiError {
    #[serde(default)]
    message: Option<String>,
}

fn api_error_message(body: &[u8]) -> Option<String> {
    let message = serde_json::from_slice::<ErrorEnvelope>(body)
        .ok()
        .and_then(|envelope| envelope.error.message)?;
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(512).collect())
}

/// A Drive v3 file resource with the fields used by SourisBoard.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveFile {
    /// Stable Drive file id.
    pub id: String,
    /// Display name.
    #[serde(default)]
    pub name: Option<String>,
    /// MIME type.
    #[serde(default)]
    pub mime_type: Option<String>,
    /// MD5 checksum for binary files. Google-native files omit it.
    #[serde(default)]
    pub md5_checksum: Option<String>,
    /// RFC 3339 modification timestamp.
    #[serde(default)]
    pub modified_time: Option<String>,
    /// Parent folder ids.
    #[serde(default)]
    pub parents: Option<Vec<String>>,
    /// Whether the file is in the Drive trash.
    #[serde(default)]
    pub trashed: Option<bool>,
    /// Size in bytes, encoded as a decimal string by Drive.
    #[serde(default)]
    pub size: Option<String>,
    /// Creation timestamp.
    #[serde(default)]
    pub created_time: Option<String>,
    /// Browser link.
    #[serde(default)]
    pub web_view_link: Option<String>,
    /// Whether the user explicitly trashed the file.
    #[serde(default)]
    pub explicitly_trashed: Option<bool>,
}

impl DriveFile {
    /// Returns whether this resource is a folder.
    pub fn is_folder(&self) -> bool {
        self.mime_type.as_deref() == Some(FOLDER_MIME_TYPE)
    }

    /// Returns whether this resource should be treated as deleted.
    pub fn is_trashed(&self) -> bool {
        self.trashed.unwrap_or(false) || self.explicitly_trashed.unwrap_or(false)
    }

    /// Parses `modifiedTime` as RFC 3339.
    pub fn modified_at(&self) -> Option<OffsetDateTime> {
        self.modified_time
            .as_deref()
            .and_then(|value| OffsetDateTime::parse(value, &Rfc3339).ok())
    }

    /// Parses the decimal `size` field.
    pub fn size_bytes(&self) -> Option<u64> {
        self.size.as_deref()?.parse().ok()
    }
}

/// A Drive v3 file resource with ownership information used by the host to
/// validate app folders without changing the public [`DriveFile`] shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DriveFileDetails {
    /// Stable Drive file id.
    pub id: String,
    /// Display name.
    #[serde(default)]
    pub name: Option<String>,
    /// MIME type.
    #[serde(default)]
    pub mime_type: Option<String>,
    /// MD5 checksum for binary files. Google-native files omit it.
    #[serde(default)]
    pub md5_checksum: Option<String>,
    /// RFC 3339 modification timestamp.
    #[serde(default)]
    pub modified_time: Option<String>,
    /// Parent folder ids.
    #[serde(default)]
    pub parents: Option<Vec<String>>,
    /// Whether the file is in the Drive trash.
    #[serde(default)]
    pub trashed: Option<bool>,
    /// Size in bytes, encoded as a decimal string by Drive.
    #[serde(default)]
    pub size: Option<String>,
    /// Whether the authenticated user owns the file.
    #[serde(default)]
    pub owned_by_me: Option<bool>,
}

impl DriveFileDetails {
    /// Returns whether this resource is a folder.
    pub fn is_folder(&self) -> bool {
        self.mime_type.as_deref() == Some(FOLDER_MIME_TYPE)
    }

    /// Returns whether this resource should be treated as deleted.
    pub fn is_trashed(&self) -> bool {
        self.trashed.unwrap_or(false)
    }

    /// Parses `modifiedTime` as RFC 3339.
    pub fn modified_at(&self) -> Option<OffsetDateTime> {
        self.modified_time
            .as_deref()
            .and_then(|value| OffsetDateTime::parse(value, &Rfc3339).ok())
    }

    /// Parses the decimal `size` field.
    pub fn size_bytes(&self) -> Option<u64> {
        self.size.as_deref()?.parse().ok()
    }
}

/// A Drive v3 file list response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileList {
    /// Files in this page.
    #[serde(default)]
    pub files: Vec<DriveFile>,
    /// Token for the next page, if any.
    #[serde(default)]
    pub next_page_token: Option<String>,
    /// Whether Drive could not search every corpus.
    #[serde(default)]
    pub incomplete_search: Option<bool>,
}

/// Storage quota returned by `about`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StorageQuota {
    /// Total storage limit in bytes, as a decimal string.
    #[serde(default)]
    pub limit: Option<String>,
    /// Total usage in bytes, as a decimal string.
    #[serde(default)]
    pub usage: Option<String>,
    /// Drive usage in bytes, as a decimal string.
    #[serde(default)]
    pub usage_in_drive: Option<String>,
    /// Trash usage in bytes, as a decimal string.
    #[serde(default)]
    pub usage_in_drive_trash: Option<String>,
}

/// Authenticated Drive user information.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DriveUser {
    /// Display name.
    #[serde(default)]
    pub display_name: Option<String>,
    /// Email address.
    #[serde(default)]
    pub email_address: Option<String>,
    /// Stable permission id.
    #[serde(default)]
    pub permission_id: Option<String>,
    /// Profile photo URL.
    #[serde(default)]
    pub photo_link: Option<String>,
}

/// Response from the Drive `about` endpoint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DriveAbout {
    /// Storage quota details.
    #[serde(default)]
    pub storage_quota: StorageQuota,
    /// Authenticated user, when requested and available.
    #[serde(default)]
    pub user: Option<DriveUser>,
}

/// One change record from the Drive changes feed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DriveChange {
    /// Change type, such as `file`.
    #[serde(default)]
    pub change_type: Option<String>,
    /// Id of the affected file.
    #[serde(default)]
    pub file_id: Option<String>,
    /// File resource, when not removed.
    #[serde(default)]
    pub file: Option<DriveFile>,
    /// Whether the file was removed from this view.
    #[serde(default)]
    pub removed: Option<bool>,
    /// RFC 3339 time of the change.
    #[serde(default)]
    pub time: Option<String>,
}

/// A page of changes plus the token to continue.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ChangeList {
    /// Changes in this page.
    #[serde(default)]
    pub changes: Vec<DriveChange>,
    /// Token for the next page, if any.
    #[serde(default)]
    pub next_page_token: Option<String>,
    /// Token for a fresh start once this page is the last one.
    #[serde(default)]
    pub new_start_page_token: Option<String>,
}

/// Response from the start-page-token endpoint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartPageToken {
    /// Opaque token accepted by the changes feed.
    pub start_page_token: String,
}

/// Upload metadata and in-memory content.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UploadFile<'a> {
    /// File name.
    pub name: &'a str,
    /// Content MIME type.
    pub mime_type: &'a str,
    /// Parent folder id. `None` uploads into My Drive root.
    pub parent_id: Option<&'a str>,
    /// File content.
    pub content: &'a [u8],
}

impl<'a> UploadFile<'a> {
    /// Builds an upload with no explicit parent.
    pub fn new(name: &'a str, mime_type: &'a str, content: &'a [u8]) -> Self {
        Self {
            name,
            mime_type,
            parent_id: None,
            content,
        }
    }

    /// Sets the parent folder id.
    pub fn with_parent(mut self, parent_id: &'a str) -> Self {
        self.parent_id = Some(parent_id);
        self
    }
}

/// Metadata patch for [`DriveClient::update_file`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FilePatch {
    /// New display name.
    pub name: Option<String>,
    /// New MIME type.
    pub mime_type: Option<String>,
    /// Whether to trash or untrash the file.
    pub trashed: Option<bool>,
    /// Parents to add.
    pub add_parents: Vec<String>,
    /// Parents to remove.
    pub remove_parents: Vec<String>,
}

impl FilePatch {
    /// Creates an empty patch.
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets the file name.
    pub fn rename(mut self, name: impl Into<String>) -> Self {
        self.name = Some(name.into());
        self
    }

    /// Sets the MIME type.
    pub fn with_mime_type(mut self, mime_type: impl Into<String>) -> Self {
        self.mime_type = Some(mime_type.into());
        self
    }

    /// Sets the trashed flag.
    pub fn trashed(mut self, trashed: bool) -> Self {
        self.trashed = Some(trashed);
        self
    }

    /// Adds a parent id.
    pub fn add_parent(mut self, parent_id: impl Into<String>) -> Self {
        self.add_parents.push(parent_id.into());
        self
    }

    /// Removes a parent id.
    pub fn remove_parent(mut self, parent_id: impl Into<String>) -> Self {
        self.remove_parents.push(parent_id.into());
        self
    }

    /// Returns whether this patch would change nothing.
    pub fn is_empty(&self) -> bool {
        self.name.is_none()
            && self.mime_type.is_none()
            && self.trashed.is_none()
            && self.add_parents.is_empty()
            && self.remove_parents.is_empty()
    }

    fn to_json(&self) -> Value {
        let mut map = serde_json::Map::new();
        if let Some(name) = &self.name {
            map.insert("name".to_owned(), Value::String(name.clone()));
        }
        if let Some(mime_type) = &self.mime_type {
            map.insert("mimeType".to_owned(), Value::String(mime_type.clone()));
        }
        if let Some(trashed) = self.trashed {
            map.insert("trashed".to_owned(), Value::Bool(trashed));
        }
        Value::Object(map)
    }
}

/// Async Google Drive v3 client.
#[derive(Clone)]
pub struct DriveClient {
    http: Client,
    access_token: String,
    endpoints: DriveEndpoints,
    retry: RetryPolicy,
}

impl fmt::Debug for DriveClient {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("DriveClient")
            .field("access_token", &"<redacted>")
            .field("endpoints", &self.endpoints)
            .field("retry", &self.retry)
            .finish_non_exhaustive()
    }
}

impl DriveClient {
    /// Creates a client with a default HTTP client and Google endpoints.
    pub fn new(access_token: impl Into<String>) -> Self {
        Self {
            http: Client::new(),
            access_token: access_token.into(),
            endpoints: DriveEndpoints::default(),
            retry: RetryPolicy::default(),
        }
    }

    /// Creates a client with a caller-provided HTTP client.
    pub fn with_http_client(http: Client, access_token: impl Into<String>) -> Self {
        Self {
            http,
            access_token: access_token.into(),
            endpoints: DriveEndpoints::default(),
            retry: RetryPolicy::default(),
        }
    }

    /// Replaces both endpoint roots.
    pub fn with_endpoints(mut self, endpoints: DriveEndpoints) -> Self {
        self.endpoints = endpoints;
        self
    }

    /// Replaces the retry policy.
    pub fn with_retry_policy(mut self, retry: RetryPolicy) -> Self {
        self.retry = retry;
        self
    }

    /// Borrows the configured endpoints.
    pub fn endpoints(&self) -> &DriveEndpoints {
        &self.endpoints
    }

    /// Borrows the retry policy.
    pub fn retry_policy(&self) -> &RetryPolicy {
        &self.retry
    }

    /// Updates the access token after an OAuth refresh.
    pub fn set_access_token(&mut self, access_token: impl Into<String>) {
        self.access_token = access_token.into();
    }

    /// Fetches storage quota and user information.
    pub async fn about_storage(&self) -> Result<DriveAbout, DriveError> {
        let url = with_query(
            self.api_url(&["about"])?,
            [(
                "fields",
                "storageQuota(limit,usage,usageInDrive,usageInDriveTrash),user(displayName,emailAddress,permissionId,photoLink)",
            )],
        );
        self.send_json(self.authorized(Method::GET, url).build()?)
            .await
    }

    /// Lists one page of a folder (default page size chosen by Drive).
    pub async fn list_folder(&self, folder_id: &str) -> Result<FileList, DriveError> {
        self.list_folder_page(folder_id, None, None).await
    }

    /// Lists a folder page with optional pagination.
    pub async fn list_folder_page(
        &self,
        folder_id: &str,
        page_token: Option<&str>,
        page_size: Option<u32>,
    ) -> Result<FileList, DriveError> {
        if folder_id.trim().is_empty() {
            return Err(DriveError::InvalidArgument(
                "folder_id must not be empty".to_owned(),
            ));
        }
        let query = format!(
            "'{}' in parents and trashed = false",
            escape_query_literal(folder_id)
        );
        let mut pairs = vec![("q", query.as_str()), ("fields", FILE_LIST_FIELDS)];
        let page_size_text;
        if let Some(page_size) = page_size {
            page_size_text = page_size.to_string();
            pairs.push(("pageSize", page_size_text.as_str()));
        }
        if let Some(page_token) = page_token {
            pairs.push(("pageToken", page_token));
        }
        let url = with_query(self.api_url(&["files"])?, pairs);
        self.send_json(self.authorized(Method::GET, url).build()?)
            .await
    }

    /// Creates a folder, optionally under `parent_id`.
    pub async fn create_folder(
        &self,
        name: &str,
        parent_id: Option<&str>,
    ) -> Result<DriveFile, DriveError> {
        if name.trim().is_empty() {
            return Err(DriveError::InvalidArgument(
                "folder name must not be empty".to_owned(),
            ));
        }
        let metadata = file_metadata(name, FOLDER_MIME_TYPE, parent_id);
        let url = with_query(self.api_url(&["files"])?, [("fields", FILE_FIELDS)]);
        let request = self.authorized(Method::POST, url).json(&metadata).build()?;
        self.send_json(request).await
    }

    /// Uploads a file with a simple multipart (`multipart/related`) request.
    ///
    /// Content is held in memory. Resumable uploads for large files are a
    /// future extension; the API surface keeps content in a single request so
    /// retries can safely clone the body.
    pub async fn upload_file(&self, upload: UploadFile<'_>) -> Result<DriveFile, DriveError> {
        validate_upload(upload)?;
        let boundary = random_boundary();
        let metadata = file_metadata(upload.name, upload.mime_type, upload.parent_id);
        let body = multipart_related_body(&boundary, &metadata, upload.mime_type, upload.content);
        let content_type = format!("multipart/related; boundary={boundary}");
        let url = with_query(
            self.upload_url(&["files"])?,
            [("uploadType", "multipart"), ("fields", FILE_FIELDS)],
        );
        let request = self
            .authorized(Method::POST, url)
            .header(CONTENT_TYPE, content_type)
            .body(body)
            .build()?;
        self.send_json(request).await
    }

    /// Updates file metadata (rename, MIME type, parents, trash state).
    pub async fn update_file(
        &self,
        file_id: &str,
        patch: &FilePatch,
    ) -> Result<DriveFile, DriveError> {
        validate_file_id(file_id)?;
        if patch.is_empty() {
            return Err(DriveError::InvalidArgument(
                "file patch must change at least one field".to_owned(),
            ));
        }
        let mut pairs = vec![("fields", FILE_FIELDS)];
        let add_parents;
        let remove_parents;
        if !patch.add_parents.is_empty() {
            add_parents = patch.add_parents.join(",");
            pairs.push(("addParents", add_parents.as_str()));
        }
        if !patch.remove_parents.is_empty() {
            remove_parents = patch.remove_parents.join(",");
            pairs.push(("removeParents", remove_parents.as_str()));
        }
        let url = with_query(self.api_url(&["files", file_id])?, pairs);
        let request = self
            .authorized(Method::PATCH, url)
            .json(&patch.to_json())
            .build()?;
        self.send_json(request).await
    }

    /// Replaces file content using a simple media upload.
    pub async fn update_file_content(
        &self,
        file_id: &str,
        mime_type: &str,
        content: &[u8],
    ) -> Result<DriveFile, DriveError> {
        validate_file_id(file_id)?;
        validate_mime_type(mime_type)?;
        let url = with_query(
            self.upload_url(&["files", file_id])?,
            [("uploadType", "media"), ("fields", FILE_FIELDS)],
        );
        let request = self
            .authorized(Method::PATCH, url)
            .header(CONTENT_TYPE, mime_type)
            .body(content.to_vec())
            .build()?;
        self.send_json(request).await
    }

    /// Fetches metadata including ownership for a single file or folder.
    pub async fn get_file_info(&self, file_id: &str) -> Result<DriveFileDetails, DriveError> {
        validate_file_id(file_id)?;
        let url = with_query(
            self.api_url(&["files", file_id])?,
            [("fields", FILE_INFO_FIELDS)],
        );
        self.send_json(self.authorized(Method::GET, url).build()?)
            .await
    }

    /// Downloads file content with the default hard limit.
    pub async fn download_file(&self, file_id: &str) -> Result<Vec<u8>, DriveError> {
        self.download_file_with_limit(file_id, DEFAULT_DOWNLOAD_LIMIT)
            .await
    }

    /// Downloads file content while enforcing a hard streaming byte limit.
    ///
    /// The response is consumed chunk by chunk so an absent or incorrect
    /// `Content-Length`/metadata size can never force an unbounded allocation.
    pub async fn download_file_with_limit(
        &self,
        file_id: &str,
        max_bytes: u64,
    ) -> Result<Vec<u8>, DriveError> {
        validate_file_id(file_id)?;
        let url = with_query(self.api_url(&["files", file_id])?, [("alt", "media")]);
        let mut response = self
            .execute(self.authorized(Method::GET, url).build()?)
            .await?;
        let status = response.status();
        let retry_after = retry_after(&response, Duration::from_secs(60));
        if !status.is_success() {
            let bytes = response.bytes().await.map_err(DriveError::Http)?;
            return Err(DriveError::from_response(status, &bytes, retry_after));
        }
        let mut content = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(DriveError::Http)? {
            let next_len = content
                .len()
                .checked_add(chunk.len())
                .ok_or(DriveError::ContentTooLarge { limit: max_bytes })?;
            if next_len as u64 > max_bytes {
                return Err(DriveError::ContentTooLarge { limit: max_bytes });
            }
            content.extend_from_slice(&chunk);
        }
        Ok(content)
    }

    /// Moves a file to the Drive trash.
    pub async fn trash_file(&self, file_id: &str) -> Result<DriveFile, DriveError> {
        self.update_file(file_id, &FilePatch::new().trashed(true))
            .await
    }

    /// Fetches a start token for the changes feed.
    pub async fn get_start_page_token(&self) -> Result<String, DriveError> {
        let url = with_query(
            self.api_url(&["changes", "startPageToken"])?,
            [("fields", "startPageToken")],
        );
        let response: StartPageToken = self
            .send_json(self.authorized(Method::GET, url).build()?)
            .await?;
        Ok(response.start_page_token)
    }

    /// Lists a page of changes, including removals.
    pub async fn list_changes(
        &self,
        page_token: &str,
        page_size: Option<u32>,
    ) -> Result<ChangeList, DriveError> {
        if page_token.trim().is_empty() {
            return Err(DriveError::InvalidArgument(
                "page_token must not be empty".to_owned(),
            ));
        }
        let mut pairs = vec![
            ("pageToken", page_token),
            ("fields", CHANGE_FIELDS),
            ("includeRemoved", "true"),
        ];
        let page_size_text;
        if let Some(page_size) = page_size {
            page_size_text = page_size.to_string();
            pairs.push(("pageSize", page_size_text.as_str()));
        }
        let url = with_query(self.api_url(&["changes"])?, pairs);
        self.send_json(self.authorized(Method::GET, url).build()?)
            .await
    }

    fn authorized(&self, method: Method, url: Url) -> reqwest::RequestBuilder {
        self.http
            .request(method, url)
            .bearer_auth(&self.access_token)
            .header(ACCEPT, "application/json")
    }

    fn api_url(&self, segments: &[&str]) -> Result<Url, DriveError> {
        endpoint_url(&self.endpoints.api_base, segments)
    }

    fn upload_url(&self, segments: &[&str]) -> Result<Url, DriveError> {
        endpoint_url(&self.endpoints.upload_base, segments)
    }

    async fn send_json<T>(&self, request: Request) -> Result<T, DriveError>
    where
        T: DeserializeOwned,
    {
        let response = self.execute(request).await?;
        let status = response.status();
        let retry_after = retry_after(&response, Duration::from_secs(60));
        let bytes = response.bytes().await.map_err(DriveError::Http)?;
        if !status.is_success() {
            return Err(DriveError::from_response(status, &bytes, retry_after));
        }
        serde_json::from_slice(&bytes)
            .map_err(|error| DriveError::InvalidResponse(error.to_string()))
    }

    async fn execute(&self, mut request: Request) -> Result<Response, DriveError> {
        let max_attempts = self.retry.max_attempts.max(1);
        let mut attempt = 1;
        loop {
            let retry_request = request.try_clone();
            let response = self.http.execute(request).await.map_err(DriveError::Http)?;
            let status = response.status();
            if !RetryPolicy::is_retryable_status(status) || attempt >= max_attempts {
                return Ok(response);
            }
            let Some(next_request) = retry_request else {
                return Ok(response);
            };
            let delay = retry_after(&response, self.retry.max_delay)
                .unwrap_or_else(|| self.retry.delay_for(attempt, rand::random::<f64>()));
            drop(response);
            tokio::time::sleep(delay).await;
            request = next_request;
            attempt += 1;
        }
    }
}

fn retry_after(response: &Response, cap: Duration) -> Option<Duration> {
    response
        .headers()
        .get(RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| parse_retry_after(value, cap))
}

fn endpoint_url(base: &Url, segments: &[&str]) -> Result<Url, DriveError> {
    let mut url = base.clone();
    {
        let mut path = url.path_segments_mut().map_err(|_| {
            DriveError::InvalidEndpoint("base URL cannot have path segments".to_owned())
        })?;
        path.pop_if_empty();
        for segment in segments {
            path.push(segment);
        }
    }
    Ok(url)
}

fn with_query<'a>(mut url: Url, pairs: impl IntoIterator<Item = (&'a str, &'a str)>) -> Url {
    {
        let mut query = url.query_pairs_mut();
        for (key, value) in pairs {
            query.append_pair(key, value);
        }
    }
    url
}

fn validate_file_id(file_id: &str) -> Result<(), DriveError> {
    if file_id.trim().is_empty() {
        return Err(DriveError::InvalidArgument(
            "file_id must not be empty".to_owned(),
        ));
    }
    Ok(())
}

fn validate_mime_type(mime_type: &str) -> Result<(), DriveError> {
    if mime_type.trim().is_empty() || mime_type.contains(['\r', '\n']) || !mime_type.contains('/') {
        return Err(DriveError::InvalidArgument(
            "mime_type must be a non-empty type/subtype".to_owned(),
        ));
    }
    Ok(())
}

fn validate_upload(upload: UploadFile<'_>) -> Result<(), DriveError> {
    if upload.name.trim().is_empty() {
        return Err(DriveError::InvalidArgument(
            "file name must not be empty".to_owned(),
        ));
    }
    if upload.name.contains(['\r', '\n', '\0']) {
        return Err(DriveError::InvalidArgument(
            "file name contains control characters".to_owned(),
        ));
    }
    validate_mime_type(upload.mime_type)
}

fn escape_query_literal(value: &str) -> String {
    value.replace('\\', "\\\\").replace('\'', "\\'")
}

fn file_metadata(name: &str, mime_type: &str, parent_id: Option<&str>) -> Value {
    let mut map = serde_json::Map::new();
    map.insert("name".to_owned(), Value::String(name.to_owned()));
    map.insert("mimeType".to_owned(), Value::String(mime_type.to_owned()));
    if let Some(parent_id) = parent_id {
        map.insert("parents".to_owned(), json!([parent_id]));
    }
    Value::Object(map)
}

fn random_boundary() -> String {
    let mut bytes = [0_u8; 16];
    rand::rng().fill(&mut bytes);
    let mut boundary = String::with_capacity(40);
    boundary.push_str("souris-");
    for byte in bytes {
        use std::fmt::Write as _;
        write!(boundary, "{byte:02x}").expect("writing to a String cannot fail");
    }
    boundary
}

/// Builds a Drive `multipart/related` upload body.
///
/// This is public so hosts can inspect and golden-test the wire format without
/// performing HTTP. The caller owns the boundary and MIME validation.
pub fn multipart_related_body(
    boundary: &str,
    metadata: &Value,
    mime_type: &str,
    content: &[u8],
) -> Vec<u8> {
    let mut body = Vec::with_capacity(content.len() + 256);
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(b"Content-Type: application/json; charset=UTF-8\r\n\r\n");
    body.extend_from_slice(metadata.to_string().as_bytes());
    body.extend_from_slice(b"\r\n");
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(format!("Content-Type: {mime_type}\r\n\r\n").as_bytes());
    body.extend_from_slice(content);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_endpoints_target_google_drive_v3() {
        let endpoints = DriveEndpoints::default();
        assert_eq!(
            endpoints.api_base.as_str(),
            "https://www.googleapis.com/drive/v3"
        );
        assert_eq!(
            endpoints.upload_base.as_str(),
            "https://www.googleapis.com/upload/drive/v3"
        );
        let custom =
            DriveEndpoints::new("http://localhost:1/drive/v3", "http://localhost:1/upload")
                .unwrap();
        assert_eq!(custom.api_base.host_str(), Some("localhost"));
        assert!(DriveEndpoints::new("not a url", "http://localhost/upload").is_err());
    }

    #[test]
    fn retry_policy_is_exponential_capped_and_jittered() {
        let policy = RetryPolicy::new(
            5,
            Duration::from_millis(100),
            Duration::from_millis(500),
            0.2,
        );
        assert_eq!(policy.delay_for(1, 1.0), Duration::from_millis(100));
        assert_eq!(policy.delay_for(2, 1.0), Duration::from_millis(200));
        assert_eq!(policy.delay_for(3, 1.0), Duration::from_millis(400));
        assert_eq!(policy.delay_for(4, 1.0), Duration::from_millis(500));
        assert_eq!(policy.delay_for(30, 1.0), Duration::from_millis(500));
        assert_eq!(policy.delay_for(1, 0.0), Duration::from_millis(80));
        assert_eq!(policy.delay_for(1, 0.5), Duration::from_millis(90));
        assert_eq!(policy.delay_for(0, 1.0), Duration::from_millis(100));
    }

    #[test]
    fn retry_policy_only_retries_429_and_5xx() {
        assert!(RetryPolicy::is_retryable_status(
            StatusCode::TOO_MANY_REQUESTS
        ));
        assert!(RetryPolicy::is_retryable_status(
            StatusCode::INTERNAL_SERVER_ERROR
        ));
        assert!(RetryPolicy::is_retryable_status(StatusCode::BAD_GATEWAY));
        assert!(!RetryPolicy::is_retryable_status(StatusCode::UNAUTHORIZED));
        assert!(!RetryPolicy::is_retryable_status(StatusCode::NOT_FOUND));
        assert!(!RetryPolicy::is_retryable_status(StatusCode::BAD_REQUEST));
    }

    #[test]
    fn retry_after_parses_seconds_and_caps() {
        assert_eq!(
            parse_retry_after("7", Duration::from_secs(60)),
            Some(Duration::from_secs(7))
        );
        assert_eq!(
            parse_retry_after("120", Duration::from_secs(60)),
            Some(Duration::from_secs(60))
        );
        assert_eq!(
            parse_retry_after("Wed, 21 Oct 2015 07:28:00 GMT", Duration::from_secs(60)),
            None
        );
        assert_eq!(parse_retry_after("-1", Duration::from_secs(60)), None);
    }

    #[test]
    fn file_dto_exposes_drive_fields_and_helpers() {
        let file: DriveFile = serde_json::from_str(
            r#"{
                "id":"abc",
                "name":"note.md",
                "mimeType":"text/markdown",
                "md5Checksum":"d41d8cd98f00b204e9800998ecf8427e",
                "modifiedTime":"2026-01-02T03:04:05.678Z",
                "parents":["root"],
                "trashed":false,
                "size":"123",
                "explicitlyTrashed":false
            }"#,
        )
        .unwrap();
        assert_eq!(file.id, "abc");
        assert_eq!(
            file.md5_checksum.as_deref(),
            Some("d41d8cd98f00b204e9800998ecf8427e")
        );
        assert_eq!(
            file.parents.as_deref(),
            Some(["root".to_owned()].as_slice())
        );
        assert!(!file.is_folder());
        assert!(!file.is_trashed());
        assert_eq!(file.size_bytes(), Some(123));
        assert!(file.modified_at().is_some());
    }

    #[test]
    fn folder_and_trashed_helpers_work() {
        let folder = DriveFile {
            id: "f".to_owned(),
            mime_type: Some(FOLDER_MIME_TYPE.to_owned()),
            trashed: Some(true),
            ..DriveFile {
                id: String::new(),
                name: None,
                mime_type: None,
                md5_checksum: None,
                modified_time: None,
                parents: None,
                trashed: None,
                size: None,
                created_time: None,
                web_view_link: None,
                explicitly_trashed: None,
            }
        };
        assert!(folder.is_folder());
        assert!(folder.is_trashed());
        assert_eq!(folder.size_bytes(), None);
    }

    #[test]
    fn multipart_body_has_json_part_then_binary_part() {
        let metadata = file_metadata("a.txt", "text/plain", Some("parent"));
        let body = multipart_related_body("BOUNDARY", &metadata, "text/plain", b"hello");
        let text = String::from_utf8_lossy(&body);
        assert!(
            text.starts_with("--BOUNDARY\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n")
        );
        assert!(text.contains("\"name\":\"a.txt\""));
        assert!(text.contains("\"parents\":[\"parent\"]"));
        assert!(text.contains(
            "\r\n--BOUNDARY\r\nContent-Type: text/plain\r\n\r\nhello\r\n--BOUNDARY--\r\n"
        ));
    }

    #[test]
    fn error_statuses_map_to_stable_codes() {
        let cases = [
            (StatusCode::UNAUTHORIZED, "unauthorized"),
            (StatusCode::FORBIDDEN, "forbidden"),
            (StatusCode::NOT_FOUND, "not_found"),
            (StatusCode::GONE, "not_found"),
            (StatusCode::TOO_MANY_REQUESTS, "rate_limited"),
            (StatusCode::INTERNAL_SERVER_ERROR, "server_error"),
            (StatusCode::BAD_REQUEST, "invalid_request"),
            (StatusCode::CONFLICT, "invalid_request"),
        ];
        for (status, code) in cases {
            let error = DriveError::from_response(status, b"{}", None);
            assert_eq!(error.code(), code, "{status}");
        }
    }

    #[test]
    fn api_error_message_is_extracted_and_truncated() {
        let body = br#"{"error":{"code":404,"message":"File not found."}}"#;
        let error = DriveError::from_response(StatusCode::NOT_FOUND, body, None);
        assert_eq!(error.code(), "not_found");
        assert!(error.to_string().contains("File not found."));

        let long = serde_json::json!({"error": {"message": "x".repeat(900)}}).to_string();
        let error = DriveError::from_response(StatusCode::FORBIDDEN, long.as_bytes(), None);
        let rendered = error.to_string();
        assert!(rendered.len() < 600);
    }

    #[test]
    fn file_patch_json_omits_absent_fields() {
        let patch = FilePatch::new().rename("new.md").trashed(true);
        assert_eq!(
            patch.to_json(),
            serde_json::json!({"name": "new.md", "trashed": true})
        );
        assert!(!patch.is_empty());
        assert!(FilePatch::new().is_empty());
    }

    #[test]
    fn query_literals_are_escaped() {
        assert_eq!(escape_query_literal("plain"), "plain");
        assert_eq!(escape_query_literal("a'b\\c"), "a\\'b\\\\c");
    }

    #[test]
    fn upload_validation_rejects_unsafe_metadata() {
        assert!(validate_upload(UploadFile::new("", "text/plain", b"")).is_err());
        assert!(validate_upload(UploadFile::new("a\r\nb", "text/plain", b"")).is_err());
        assert!(validate_upload(UploadFile::new("a", "not-a-mime", b"")).is_err());
        assert!(validate_upload(UploadFile::new("a", "text/plain\nx", b"")).is_err());
        assert!(validate_upload(UploadFile::new("a", "text/plain", b"")).is_ok());
    }

    #[tokio::test]
    async fn streamed_downloads_ignore_lying_metadata_and_enforce_the_cap() {
        use wiremock::matchers::{method, path};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/drive/v3/files/file-1"))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(vec![b'x'; 32]))
            .expect(2)
            .mount(&server)
            .await;
        let client = DriveClient::new("token").with_endpoints(
            DriveEndpoints::new(
                format!("{}/drive/v3", server.uri()),
                format!("{}/upload/drive/v3", server.uri()),
            )
            .unwrap(),
        );

        let error = client
            .download_file_with_limit("file-1", 16)
            .await
            .unwrap_err();
        assert_eq!(error.code(), "content_too_large");

        let bytes = client.download_file_with_limit("file-1", 32).await.unwrap();
        assert_eq!(bytes.len(), 32);
    }

    #[test]
    fn endpoint_builder_appends_without_dropping_base_path() {
        let base = Url::parse("https://example.test/drive/v3/").unwrap();
        let url = endpoint_url(&base, &["files", "id with/slash"]).unwrap();
        assert_eq!(
            url.as_str(),
            "https://example.test/drive/v3/files/id%20with%2Fslash"
        );
        let with_query = with_query(url, [("q", "a b")]);
        assert!(with_query.as_str().ends_with("?q=a+b"));
    }
}

use std::time::Duration;

use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;
use url::Url;

/// Google Drive v3 metadata API root.
pub const DRIVE_API_BASE: &str = "https://www.googleapis.com/drive/v3";
/// Google Drive v3 upload API root.
pub const DRIVE_UPLOAD_BASE: &str = "https://www.googleapis.com/upload/drive/v3";
/// MIME type used for folders in Google Drive.
pub const FOLDER_MIME_TYPE: &str = "application/vnd.google-apps.folder";

pub(super) const FILE_FIELDS: &str = "id,name,mimeType,md5Checksum,modifiedTime,parents,trashed,size,createdTime,webViewLink,explicitlyTrashed";
pub(super) const FILE_INFO_FIELDS: &str =
    "id,name,mimeType,md5Checksum,modifiedTime,parents,trashed,size,ownedByMe";
pub(super) const FILE_LIST_FIELDS: &str = "nextPageToken,incompleteSearch,files(id,name,mimeType,md5Checksum,modifiedTime,parents,trashed,size,createdTime,webViewLink,explicitlyTrashed)";
/// Default hard limit for [`DriveClient::download_file`].
pub const DEFAULT_DOWNLOAD_LIMIT: u64 = 64 * 1024 * 1024;
pub(super) const CHANGE_FIELDS: &str = "nextPageToken,newStartPageToken,changes(changeType,fileId,removed,time,file(id,name,mimeType,md5Checksum,modifiedTime,parents,trashed,size,explicitlyTrashed))";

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

    pub(super) fn from_response(
        status: StatusCode,
        body: &[u8],
        retry_after: Option<Duration>,
    ) -> Self {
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

pub(super) fn api_error_message(body: &[u8]) -> Option<String> {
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

    pub(super) fn to_json(&self) -> Value {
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

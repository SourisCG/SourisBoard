//! Google Drive foundation for SourisBoard.
//!
//! This crate has three layers:
//! - [`oauth`]: PKCE authorization URL generation and token exchange/refresh.
//! - [`drive`]: an async Drive v3 client with injectable endpoints and retries.
//! - [`sync`]: a pure, conservative three-way sync decision model.
//!
//! Tokens are never persisted here. The desktop host owns secure storage and
//! can update a [`drive::DriveClient`] after refreshing a token.

#![forbid(unsafe_code)]

pub mod drive;
pub mod manifest;
pub mod oauth;
pub mod sync;

pub use drive::{
    parse_retry_after, ChangeList, DriveAbout, DriveChange, DriveClient, DriveEndpoints,
    DriveError, DriveFile, DriveFileDetails, DriveUser, FileList, FilePatch, RetryPolicy,
    StartPageToken, StorageQuota, UploadFile, DEFAULT_DOWNLOAD_LIMIT, DRIVE_API_BASE,
    DRIVE_UPLOAD_BASE, FOLDER_MIME_TYPE,
};
pub use manifest::{Manifest, ManifestError, MANIFEST_SCHEMA_VERSION};
pub use oauth::{
    build_authorize_url, validate_loopback_redirect, OAuthClient, OAuthConfig, OAuthError,
    PkcePair, RefreshTokenForm, TokenExchangeForm, TokenSet, GOOGLE_AUTH_URI,
    GOOGLE_DRIVE_FILE_SCOPE, GOOGLE_REVOKE_URI, GOOGLE_TOKEN_URI,
};
pub use sync::{
    conflict_copy_name, conflict_copy_name_unique, conflict_timestamp, decide,
    normalize_relative_path, BaseState, ConflictKind, Decision, LocalState, RemoteState,
    SyncSelection, Tombstone, Tombstones,
};

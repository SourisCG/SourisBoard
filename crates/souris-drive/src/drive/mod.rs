//! Minimal, testable Google Drive v3 client.
//!
//! The client intentionally accepts an access token instead of owning an OAuth
//! session. The host application owns token persistence and refresh, and can
//! swap the access token on an existing client after a refresh.

mod client;
mod types;

#[cfg(test)]
mod tests;

pub use client::{multipart_related_body, DriveClient};
pub use types::{
    parse_retry_after, ChangeList, DriveAbout, DriveChange, DriveEndpoints, DriveError, DriveFile,
    DriveFileDetails, DriveUser, FileList, FilePatch, RetryPolicy, StartPageToken, StorageQuota,
    UploadFile, DEFAULT_DOWNLOAD_LIMIT, DRIVE_API_BASE, DRIVE_UPLOAD_BASE, FOLDER_MIME_TYPE,
};

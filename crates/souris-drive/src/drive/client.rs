use std::fmt;
use std::time::Duration;

use rand::RngExt as _;
use reqwest::header::{ACCEPT, CONTENT_TYPE, RETRY_AFTER};
use reqwest::{Client, Method, Request, Response};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use url::Url;

use super::types::{
    parse_retry_after, ChangeList, DriveAbout, DriveEndpoints, DriveError, DriveFile,
    DriveFileDetails, FileList, FilePatch, RetryPolicy, StartPageToken, UploadFile, CHANGE_FIELDS,
    DEFAULT_DOWNLOAD_LIMIT, FILE_FIELDS, FILE_INFO_FIELDS, FILE_LIST_FIELDS, FOLDER_MIME_TYPE,
};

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

pub(super) fn endpoint_url(base: &Url, segments: &[&str]) -> Result<Url, DriveError> {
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

pub(super) fn with_query<'a>(
    mut url: Url,
    pairs: impl IntoIterator<Item = (&'a str, &'a str)>,
) -> Url {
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

pub(super) fn validate_upload(upload: UploadFile<'_>) -> Result<(), DriveError> {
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

pub(super) fn escape_query_literal(value: &str) -> String {
    value.replace('\\', "\\\\").replace('\'', "\\'")
}

pub(super) fn file_metadata(name: &str, mime_type: &str, parent_id: Option<&str>) -> Value {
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

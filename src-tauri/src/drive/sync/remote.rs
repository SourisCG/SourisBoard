use std::collections::{BTreeMap, VecDeque};

use souris_drive::{normalize_relative_path, DriveClient, DriveFile};
use time::OffsetDateTime;

use super::APP_FOLDER_NAME;
use crate::drive::error::DriveFailure;

pub(crate) trait SyncEvents: Send + Sync {
    fn progress(&self, phase: &str, path: Option<&str>, done: usize, total: usize);
    fn conflict(&self, path: &str, conflict_path: &str);
    fn error(&self, code: &str, message: &str);
}

#[cfg(test)]
pub(crate) struct NoopEvents;

#[cfg(test)]
impl SyncEvents for NoopEvents {
    fn progress(&self, _phase: &str, _path: Option<&str>, _done: usize, _total: usize) {}
    fn conflict(&self, _path: &str, _conflict_path: &str) {}
    fn error(&self, _code: &str, _message: &str) {}
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RemoteEntry {
    pub id: String,
    pub rel_path: String,
    pub md5: Option<String>,
    pub modified_ms: Option<i64>,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct RemoteListing {
    pub root_id: String,
    pub files: BTreeMap<String, RemoteEntry>,
    pub folders: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RemoteFileInfo {
    pub id: String,
    pub md5: Option<String>,
    pub modified_ms: Option<i64>,
    pub size: Option<u64>,
}

pub(crate) trait RemoteBackend: Send + Sync {
    async fn list_tree(&self, root_id: &str) -> Result<RemoteListing, DriveFailure>;
    async fn create_folder(&self, parent_id: &str, name: &str) -> Result<String, DriveFailure>;
    async fn download(&self, file_id: &str, max_bytes: u64) -> Result<Vec<u8>, DriveFailure>;
    async fn stat(&self, file_id: &str) -> Result<RemoteFileInfo, DriveFailure>;
    async fn upload_new(
        &self,
        parent_id: &str,
        name: &str,
        mime_type: &str,
        content: &[u8],
    ) -> Result<RemoteFileInfo, DriveFailure>;
    async fn replace(
        &self,
        file_id: &str,
        mime_type: &str,
        content: &[u8],
    ) -> Result<RemoteFileInfo, DriveFailure>;
    async fn trash(&self, file_id: &str) -> Result<(), DriveFailure>;
}

pub(crate) struct DriveRemote {
    client: DriveClient,
}

impl DriveRemote {
    pub(crate) fn new(client: DriveClient) -> Self {
        Self { client }
    }
}

impl RemoteBackend for DriveRemote {
    async fn list_tree(&self, root_id: &str) -> Result<RemoteListing, DriveFailure> {
        let mut listing = RemoteListing {
            root_id: root_id.to_owned(),
            files: BTreeMap::new(),
            folders: BTreeMap::new(),
        };
        listing.folders.insert(String::new(), root_id.to_owned());
        let mut queue = VecDeque::from([(root_id.to_owned(), String::new())]);
        while let Some((folder_id, prefix)) = queue.pop_front() {
            for file in list_all_files(&self.client, &folder_id).await? {
                if file.is_trashed() {
                    continue;
                }
                let Some(name) = file.name.clone() else {
                    continue;
                };
                let relative = if prefix.is_empty() {
                    name
                } else {
                    format!("{prefix}/{name}")
                };
                let Some(relative) = normalize_relative_path(&relative) else {
                    continue;
                };
                if relative.is_empty() {
                    continue;
                }
                if file.is_folder() {
                    listing.folders.insert(relative.clone(), file.id.clone());
                    queue.push_back((file.id, relative));
                } else {
                    let entry = remote_entry_from_file(&file, &relative);
                    listing.files.entry(relative).or_insert(entry);
                }
            }
        }
        Ok(listing)
    }

    async fn create_folder(&self, parent_id: &str, name: &str) -> Result<String, DriveFailure> {
        let folder = self
            .client
            .create_folder(name, Some(parent_id))
            .await
            .map_err(DriveFailure::from_drive)?;
        Ok(folder.id)
    }

    async fn download(&self, file_id: &str, max_bytes: u64) -> Result<Vec<u8>, DriveFailure> {
        self.client
            .download_file_with_limit(file_id, max_bytes)
            .await
            .map_err(DriveFailure::from_drive)
    }

    async fn stat(&self, file_id: &str) -> Result<RemoteFileInfo, DriveFailure> {
        let details = self
            .client
            .get_file_info(file_id)
            .await
            .map_err(DriveFailure::from_drive)?;
        let modified_ms = details.modified_at().and_then(offset_ms);
        let size = details.size_bytes();
        Ok(RemoteFileInfo {
            id: details.id,
            md5: normalized_hash(details.md5_checksum.as_deref()),
            modified_ms,
            size,
        })
    }

    async fn upload_new(
        &self,
        parent_id: &str,
        name: &str,
        mime_type: &str,
        content: &[u8],
    ) -> Result<RemoteFileInfo, DriveFailure> {
        let upload = souris_drive::UploadFile::new(name, mime_type, content).with_parent(parent_id);
        let file = self
            .client
            .upload_file(upload)
            .await
            .map_err(DriveFailure::from_drive)?;
        Ok(remote_file_info(file))
    }

    async fn replace(
        &self,
        file_id: &str,
        mime_type: &str,
        content: &[u8],
    ) -> Result<RemoteFileInfo, DriveFailure> {
        let file = self
            .client
            .update_file_content(file_id, mime_type, content)
            .await
            .map_err(DriveFailure::from_drive)?;
        Ok(remote_file_info(file))
    }

    async fn trash(&self, file_id: &str) -> Result<(), DriveFailure> {
        self.client
            .trash_file(file_id)
            .await
            .map(|_| ())
            .map_err(DriveFailure::from_drive)
    }
}

pub(crate) async fn find_app_root(
    client: &DriveClient,
    current: Option<&str>,
) -> Result<Option<String>, DriveFailure> {
    let root_children = list_all_files(client, "root").await?;
    if let Some(current) = current {
        if root_children.iter().any(|file| file.id == current) {
            match client.get_file_info(current).await {
                Ok(details) if is_valid_app_root(&details) => return Ok(Some(current.to_owned())),
                Ok(_) | Err(souris_drive::DriveError::NotFound { .. }) => {}
                Err(error) => return Err(DriveFailure::from_drive(error)),
            }
        }
    }
    for file in root_children {
        if !file.is_folder() || file.is_trashed() || file.name.as_deref() != Some(APP_FOLDER_NAME) {
            continue;
        }
        match client.get_file_info(&file.id).await {
            Ok(details) if is_valid_app_root(&details) => return Ok(Some(file.id)),
            Ok(_) | Err(souris_drive::DriveError::NotFound { .. }) => {}
            Err(error) => return Err(DriveFailure::from_drive(error)),
        }
    }
    Ok(None)
}

pub(crate) async fn ensure_app_root(
    client: &DriveClient,
    current: Option<&str>,
) -> Result<String, DriveFailure> {
    if let Some(found) = find_app_root(client, current).await? {
        return Ok(found);
    }
    let folder = client
        .create_folder(APP_FOLDER_NAME, Some("root"))
        .await
        .map_err(DriveFailure::from_drive)?;
    Ok(folder.id)
}

pub(super) fn is_valid_app_root(details: &souris_drive::DriveFileDetails) -> bool {
    details.is_folder()
        && !details.is_trashed()
        && details.name.as_deref() == Some(APP_FOLDER_NAME)
        && details.owned_by_me == Some(true)
}

pub(crate) async fn find_vault_root(
    client: &DriveClient,
    app_root_id: &str,
    folder_name: &str,
    current: Option<&str>,
) -> Result<Option<String>, DriveFailure> {
    let children = list_all_files(client, app_root_id).await?;
    if let Some(current) = current {
        if children.iter().any(|file| file.id == current) {
            match client.get_file_info(current).await {
                Ok(details) if is_valid_vault_root(&details, folder_name) => {
                    return Ok(Some(current.to_owned()));
                }
                Ok(_) | Err(souris_drive::DriveError::NotFound { .. }) => {}
                Err(error) => return Err(DriveFailure::from_drive(error)),
            }
        }
    }
    for file in children {
        if !file.is_folder() || file.is_trashed() || file.name.as_deref() != Some(folder_name) {
            continue;
        }
        match client.get_file_info(&file.id).await {
            Ok(details) if is_valid_vault_root(&details, folder_name) => return Ok(Some(file.id)),
            Ok(_) | Err(souris_drive::DriveError::NotFound { .. }) => {}
            Err(error) => return Err(DriveFailure::from_drive(error)),
        }
    }
    Ok(None)
}

pub(crate) async fn ensure_vault_root(
    client: &DriveClient,
    app_root_id: &str,
    folder_name: &str,
    current: Option<&str>,
) -> Result<String, DriveFailure> {
    if let Some(found) = find_vault_root(client, app_root_id, folder_name, current).await? {
        return Ok(found);
    }
    let folder = client
        .create_folder(folder_name, Some(app_root_id))
        .await
        .map_err(DriveFailure::from_drive)?;
    Ok(folder.id)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RemoteVaultFolder {
    pub id: String,
    pub name: String,
    pub modified_at: Option<String>,
}

pub(crate) async fn list_remote_vault_folders(
    client: &DriveClient,
    app_root_id: &str,
) -> Result<Vec<RemoteVaultFolder>, DriveFailure> {
    let children = list_all_files(client, app_root_id).await?;
    let mut folders = Vec::new();
    for file in children {
        if !file.is_folder() || file.is_trashed() {
            continue;
        }
        let Some(name) = file
            .name
            .clone()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
        else {
            continue;
        };
        folders.push(RemoteVaultFolder {
            id: file.id,
            name,
            modified_at: file.modified_time,
        });
    }
    folders.sort_by_key(|left| left.name.to_lowercase());
    Ok(folders)
}

pub(super) fn is_valid_vault_root(
    details: &souris_drive::DriveFileDetails,
    expected_name: &str,
) -> bool {
    details.is_folder()
        && !details.is_trashed()
        && details.name.as_deref() == Some(expected_name)
        && details.owned_by_me == Some(true)
}

async fn list_all_files(
    client: &DriveClient,
    folder_id: &str,
) -> Result<Vec<DriveFile>, DriveFailure> {
    let mut files = Vec::new();
    let mut page_token: Option<String> = None;
    let mut pages = 0_u32;
    loop {
        let page = client
            .list_folder_page(folder_id, page_token.as_deref(), Some(1000))
            .await
            .map_err(DriveFailure::from_drive)?;
        files.extend(page.files);
        pages += 1;
        match page.next_page_token {
            Some(token) if !token.is_empty() && pages < 10_000 => page_token = Some(token),
            _ => break,
        }
    }
    Ok(files)
}

fn remote_entry_from_file(file: &DriveFile, relative: &str) -> RemoteEntry {
    RemoteEntry {
        id: file.id.clone(),
        rel_path: relative.to_owned(),
        md5: normalized_hash(file.md5_checksum.as_deref()),
        modified_ms: file.modified_at().and_then(offset_ms),
        size: file.size_bytes(),
    }
}

fn remote_file_info(file: DriveFile) -> RemoteFileInfo {
    let modified_ms = file.modified_at().and_then(offset_ms);
    let size = file.size_bytes();
    RemoteFileInfo {
        id: file.id,
        md5: normalized_hash(file.md5_checksum.as_deref()),
        modified_ms,
        size,
    }
}

fn normalized_hash(value: Option<&str>) -> Option<String> {
    value
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty())
}

pub(super) fn offset_ms(value: OffsetDateTime) -> Option<i64> {
    i64::try_from(value.unix_timestamp_nanos() / 1_000_000)
        .ok()
        .filter(|value| *value >= 0)
}

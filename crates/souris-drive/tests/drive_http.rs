use std::time::Duration;

use souris_drive::{
    DriveClient, DriveEndpoints, FilePatch, RetryPolicy, UploadFile, FOLDER_MIME_TYPE,
};
use wiremock::matchers::{
    body_json, body_string, body_string_contains, header, header_regex, method, path, query_param,
};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn endpoints(server: &MockServer) -> DriveEndpoints {
    DriveEndpoints::new(
        format!("{}/drive/v3", server.uri()),
        format!("{}/upload/drive/v3", server.uri()),
    )
    .expect("test endpoints")
}

fn client(server: &MockServer) -> DriveClient {
    DriveClient::new("access-token").with_endpoints(endpoints(server))
}

fn file_json(id: &str, name: &str) -> serde_json::Value {
    serde_json::json!({
        "id": id,
        "name": name,
        "mimeType": "text/markdown",
        "md5Checksum": "d41d8cd98f00b204e9800998ecf8427e",
        "modifiedTime": "2026-01-02T03:04:05.678Z",
        "parents": ["root"],
        "trashed": false,
        "size": "42"
    })
}

#[tokio::test]
async fn about_storage_uses_bearer_auth_and_parses_quota() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/about"))
        .and(header("authorization", "Bearer access-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "storageQuota": {
                "limit": "1000",
                "usage": "100",
                "usageInDrive": "80",
                "usageInDriveTrash": "20"
            },
            "user": {
                "displayName": "Souris",
                "emailAddress": "souris@example.test",
                "permissionId": "perm-1"
            }
        })))
        .expect(1)
        .mount(&server)
        .await;

    let about = client(&server).about_storage().await.unwrap();
    assert_eq!(about.storage_quota.limit.as_deref(), Some("1000"));
    assert_eq!(about.storage_quota.usage.as_deref(), Some("100"));
    assert_eq!(about.storage_quota.usage_in_drive.as_deref(), Some("80"));
    assert_eq!(
        about.user.as_ref().unwrap().display_name.as_deref(),
        Some("Souris")
    );
}

#[tokio::test]
async fn list_folder_sends_query_contract_and_parses_files() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/files"))
        .and(query_param(
            "q",
            "'folder-1' in parents and trashed = false",
        ))
        .and(header("authorization", "Bearer access-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "files": [file_json("file-1", "note.md")],
            "nextPageToken": "next-1",
            "incompleteSearch": false
        })))
        .expect(1)
        .mount(&server)
        .await;

    let list = client(&server).list_folder("folder-1").await.unwrap();
    assert_eq!(list.files.len(), 1);
    assert_eq!(list.files[0].id, "file-1");
    assert_eq!(list.files[0].name.as_deref(), Some("note.md"));
    assert_eq!(
        list.files[0].md5_checksum.as_deref(),
        Some("d41d8cd98f00b204e9800998ecf8427e")
    );
    assert_eq!(list.files[0].size_bytes(), Some(42));
    assert_eq!(list.next_page_token.as_deref(), Some("next-1"));
    assert_eq!(list.incomplete_search, Some(false));
}

#[tokio::test]
async fn list_folder_page_sends_pagination_parameters() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/files"))
        .and(query_param("pageToken", "page-2"))
        .and(query_param("pageSize", "50"))
        .and(query_param("q", "'root' in parents and trashed = false"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "files": []
        })))
        .expect(1)
        .mount(&server)
        .await;

    let list = client(&server)
        .list_folder_page("root", Some("page-2"), Some(50))
        .await
        .unwrap();
    assert!(list.files.is_empty());
}

#[tokio::test]
async fn create_folder_posts_json_metadata() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/drive/v3/files"))
        .and(body_json(serde_json::json!({
            "name": "Projects",
            "mimeType": FOLDER_MIME_TYPE,
            "parents": ["parent-1"]
        })))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "id": "folder-2",
            "name": "Projects",
            "mimeType": FOLDER_MIME_TYPE,
            "parents": ["parent-1"],
            "trashed": false
        })))
        .expect(1)
        .mount(&server)
        .await;

    let folder = client(&server)
        .create_folder("Projects", Some("parent-1"))
        .await
        .unwrap();
    assert_eq!(folder.id, "folder-2");
    assert!(folder.is_folder());
    assert_eq!(
        folder.parents.as_deref(),
        Some(["parent-1".to_owned()].as_slice())
    );
}

#[tokio::test]
async fn upload_file_sends_multipart_related_body() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/upload/drive/v3/files"))
        .and(query_param("uploadType", "multipart"))
        .and(header_regex(
            "content-type",
            r"^multipart/related; boundary=souris-[0-9a-f]{32}$",
        ))
        .and(body_string_contains("\"name\":\"hello.txt\""))
        .and(body_string_contains("\"parents\":[\"root-1\"]"))
        .and(body_string_contains("hello drive content"))
        .respond_with(ResponseTemplate::new(200).set_body_json(file_json("file-2", "hello.txt")))
        .expect(1)
        .mount(&server)
        .await;

    let mut upload = UploadFile::new("hello.txt", "text/plain", b"hello drive content");
    upload.parent_id = Some("root-1");
    let uploaded = client(&server).upload_file(upload).await.unwrap();
    assert_eq!(uploaded.id, "file-2");
    assert_eq!(uploaded.name.as_deref(), Some("hello.txt"));
}

#[tokio::test]
async fn update_file_patches_metadata_and_parents() {
    let server = MockServer::start().await;
    Mock::given(method("PATCH"))
        .and(path("/drive/v3/files/file-1"))
        .and(query_param("addParents", "p1,p2"))
        .and(query_param("removeParents", "p0"))
        .and(body_json(serde_json::json!({
            "name": "renamed.md",
            "mimeType": "text/markdown",
            "trashed": false
        })))
        .respond_with(ResponseTemplate::new(200).set_body_json(file_json("file-1", "renamed.md")))
        .expect(1)
        .mount(&server)
        .await;

    let patch = FilePatch::new()
        .rename("renamed.md")
        .with_mime_type("text/markdown")
        .trashed(false)
        .add_parent("p1")
        .add_parent("p2")
        .remove_parent("p0");
    let updated = client(&server).update_file("file-1", &patch).await.unwrap();
    assert_eq!(updated.name.as_deref(), Some("renamed.md"));
}

#[tokio::test]
async fn update_file_content_patches_media() {
    let server = MockServer::start().await;
    Mock::given(method("PATCH"))
        .and(path("/upload/drive/v3/files/file-1"))
        .and(query_param("uploadType", "media"))
        .and(header("content-type", "text/plain"))
        .and(body_string("new content"))
        .respond_with(ResponseTemplate::new(200).set_body_json(file_json("file-1", "note.txt")))
        .expect(1)
        .mount(&server)
        .await;

    let updated = client(&server)
        .update_file_content("file-1", "text/plain", b"new content")
        .await
        .unwrap();
    assert_eq!(updated.id, "file-1");
}

#[tokio::test]
async fn download_file_returns_raw_bytes() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/files/file-1"))
        .and(query_param("alt", "media"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(b"\x00raw bytes\xff".to_vec()))
        .expect(1)
        .mount(&server)
        .await;

    let bytes = client(&server).download_file("file-1").await.unwrap();
    assert_eq!(bytes, b"\x00raw bytes\xff");
}

#[tokio::test]
async fn trash_file_sets_trashed_true() {
    let server = MockServer::start().await;
    Mock::given(method("PATCH"))
        .and(path("/drive/v3/files/file-1"))
        .and(body_json(serde_json::json!({"trashed": true})))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "id": "file-1",
            "name": "note.md",
            "trashed": true
        })))
        .expect(1)
        .mount(&server)
        .await;

    let trashed = client(&server).trash_file("file-1").await.unwrap();
    assert!(trashed.is_trashed());
}

#[tokio::test]
async fn get_start_page_token_parses_token() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/changes/startPageToken"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "startPageToken": "start-42"
        })))
        .expect(1)
        .mount(&server)
        .await;

    assert_eq!(
        client(&server).get_start_page_token().await.unwrap(),
        "start-42"
    );
}

#[tokio::test]
async fn list_changes_contract_includes_removed_and_file_fields() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/changes"))
        .and(query_param("pageToken", "start-42"))
        .and(query_param("includeRemoved", "true"))
        .and(query_param("pageSize", "25"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "changes": [
                {
                    "changeType": "file",
                    "fileId": "file-1",
                    "time": "2026-01-02T03:04:05.678Z",
                    "file": file_json("file-1", "note.md")
                },
                {
                    "changeType": "file",
                    "fileId": "file-2",
                    "removed": true,
                    "time": "2026-01-03T03:04:05.678Z"
                }
            ],
            "nextPageToken": "next-page",
            "newStartPageToken": "fresh-start"
        })))
        .expect(1)
        .mount(&server)
        .await;

    let changes = client(&server)
        .list_changes("start-42", Some(25))
        .await
        .unwrap();
    assert_eq!(changes.changes.len(), 2);
    assert_eq!(
        changes.changes[0]
            .file
            .as_ref()
            .unwrap()
            .md5_checksum
            .as_deref(),
        Some("d41d8cd98f00b204e9800998ecf8427e")
    );
    assert_eq!(changes.changes[1].removed, Some(true));
    assert_eq!(changes.next_page_token.as_deref(), Some("next-page"));
    assert_eq!(changes.new_start_page_token.as_deref(), Some("fresh-start"));
}

#[tokio::test]
async fn rate_limited_response_is_retried_then_succeeds() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/files/file-1"))
        .respond_with(
            ResponseTemplate::new(429)
                .insert_header("retry-after", "0")
                .set_body_json(serde_json::json!({"error": {"message": "slow down"}})),
        )
        .up_to_n_times(1)
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/files/file-1"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(b"ok".to_vec()))
        .expect(1)
        .mount(&server)
        .await;

    let retry = RetryPolicy::new(3, Duration::ZERO, Duration::ZERO, 0.0);
    let bytes = client(&server)
        .with_retry_policy(retry)
        .download_file("file-1")
        .await
        .unwrap();
    assert_eq!(bytes, b"ok");
    assert_eq!(server.received_requests().await.unwrap().len(), 2);
}

#[tokio::test]
async fn server_errors_are_retried_then_mapped_to_server_error() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/files/file-1"))
        .respond_with(ResponseTemplate::new(500).set_body_json(serde_json::json!({
            "error": {"message": "boom"}
        })))
        .expect(2)
        .mount(&server)
        .await;

    let retry = RetryPolicy::new(2, Duration::ZERO, Duration::ZERO, 0.0);
    let error = client(&server)
        .with_retry_policy(retry)
        .download_file("file-1")
        .await
        .unwrap_err();
    assert_eq!(error.code(), "server_error");
    assert!(error.is_retryable());
    assert!(error.to_string().contains("boom"));
}

#[tokio::test]
async fn not_found_is_not_retried() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/files/missing"))
        .respond_with(ResponseTemplate::new(404).set_body_json(serde_json::json!({
            "error": {"message": "File not found"}
        })))
        .expect(1)
        .mount(&server)
        .await;

    let error = client(&server).download_file("missing").await.unwrap_err();
    assert_eq!(error.code(), "not_found");
    assert!(!error.is_retryable());
    assert_eq!(server.received_requests().await.unwrap().len(), 1);
}

#[tokio::test]
async fn unauthorized_and_invalid_json_have_stable_codes() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/files/a"))
        .respond_with(ResponseTemplate::new(401))
        .up_to_n_times(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/drive/v3/changes/startPageToken"))
        .respond_with(ResponseTemplate::new(200).set_body_string("{"))
        .mount(&server)
        .await;

    let client = client(&server);
    assert_eq!(
        client.download_file("a").await.unwrap_err().code(),
        "unauthorized"
    );
    assert_eq!(
        client.get_start_page_token().await.unwrap_err().code(),
        "invalid_response"
    );
}

#[tokio::test]
async fn invalid_arguments_never_hit_the_network() {
    let server = MockServer::start().await;
    let client = client(&server);
    assert_eq!(
        client.list_folder(" ").await.unwrap_err().code(),
        "invalid_argument"
    );
    assert_eq!(
        client.download_file("").await.unwrap_err().code(),
        "invalid_argument"
    );
    assert_eq!(
        client
            .update_file("id", &FilePatch::new())
            .await
            .unwrap_err()
            .code(),
        "invalid_argument"
    );
    assert_eq!(
        client.list_changes("", None).await.unwrap_err().code(),
        "invalid_argument"
    );
    assert!(server.received_requests().await.unwrap().is_empty());
}

use super::client::{
    endpoint_url, escape_query_literal, file_metadata, validate_upload, with_query,
};
use super::*;
use reqwest::StatusCode;
use std::time::Duration;
use url::Url;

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
        DriveEndpoints::new("http://localhost:1/drive/v3", "http://localhost:1/upload").unwrap();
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
    assert!(text.starts_with("--BOUNDARY\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"));
    assert!(text.contains("\"name\":\"a.txt\""));
    assert!(text.contains("\"parents\":[\"parent\"]"));
    assert!(text
        .contains("\r\n--BOUNDARY\r\nContent-Type: text/plain\r\n\r\nhello\r\n--BOUNDARY--\r\n"));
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

use souris_drive::{OAuthClient, OAuthConfig, TokenSet, GOOGLE_AUTH_URI, GOOGLE_DRIVE_FILE_SCOPE};
use time::{Duration, OffsetDateTime};
use wiremock::matchers::{body_string_contains, header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn config(server: &MockServer) -> OAuthConfig {
    OAuthConfig {
        client_id: "client-id".to_owned(),
        auth_uri: GOOGLE_AUTH_URI.to_owned(),
        token_uri: format!("{}/token", server.uri()),
        scopes: vec![GOOGLE_DRIVE_FILE_SCOPE.to_owned()],
    }
}

#[tokio::test]
async fn exchange_code_sends_pkce_form_and_parses_tokens() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/token"))
        .and(header("content-type", "application/x-www-form-urlencoded"))
        .and(body_string_contains("grant_type=authorization_code"))
        .and(body_string_contains("code=the-code"))
        .and(body_string_contains("code_verifier=the-verifier"))
        .and(body_string_contains("client_id=client-id"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "access_token": "access-1",
            "refresh_token": "refresh-1",
            "expires_in": 3600,
            "scope": GOOGLE_DRIVE_FILE_SCOPE,
            "token_type": "Bearer"
        })))
        .expect(1)
        .mount(&server)
        .await;

    let before = OffsetDateTime::now_utc();
    let client = OAuthClient::new(config(&server));
    let tokens = client
        .exchange_code(
            "the-code",
            "the-verifier",
            "http://127.0.0.1:43123/callback",
        )
        .await
        .expect("token exchange");
    let after = OffsetDateTime::now_utc();

    assert_eq!(tokens.access_token, "access-1");
    assert_eq!(tokens.refresh_token.as_deref(), Some("refresh-1"));
    assert_eq!(tokens.scope.as_deref(), Some(GOOGLE_DRIVE_FILE_SCOPE));
    assert_eq!(tokens.token_type, "Bearer");
    let expires_at = tokens.expires_at.expect("expiry");
    assert!(expires_at >= before + Duration::seconds(3599));
    assert!(expires_at <= after + Duration::seconds(3601));
}

#[tokio::test]
async fn exchange_code_includes_client_secret_when_configured() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/token"))
        .and(body_string_contains("client_secret=secret-value"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "access_token": "access",
            "token_type": "Bearer"
        })))
        .expect(1)
        .mount(&server)
        .await;

    let client = OAuthClient::new(config(&server)).with_client_secret("secret-value");
    let tokens = client
        .exchange_code("code", "verifier", "http://localhost:9999/callback")
        .await
        .unwrap();
    assert_eq!(tokens.access_token, "access");
    assert_eq!(tokens.refresh_token, None);
    assert_eq!(tokens.expires_at, None);
}

#[tokio::test]
async fn refresh_uses_refresh_grant_and_host_preserves_old_refresh_token() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/token"))
        .and(body_string_contains("grant_type=refresh_token"))
        .and(body_string_contains("refresh_token=refresh-1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "access_token": "access-2",
            "expires_in": 120,
            "scope": GOOGLE_DRIVE_FILE_SCOPE,
            "token_type": "Bearer"
        })))
        .expect(1)
        .mount(&server)
        .await;

    let old = TokenSet::bearer(
        "access-1",
        Some("refresh-1".to_owned()),
        None,
        Some(GOOGLE_DRIVE_FILE_SCOPE.to_owned()),
    );
    let client = OAuthClient::new(config(&server));
    let refreshed = client.refresh("refresh-1").await.unwrap();
    assert_eq!(refreshed.access_token, "access-2");
    assert_eq!(refreshed.refresh_token, None);

    let combined = old.with_refresh(refreshed);
    assert_eq!(combined.access_token, "access-2");
    assert_eq!(combined.refresh_token.as_deref(), Some("refresh-1"));
    assert_eq!(combined.scope.as_deref(), Some(GOOGLE_DRIVE_FILE_SCOPE));
}

#[tokio::test]
async fn refresh_rejects_empty_token_without_http_request() {
    let server = MockServer::start().await;
    let client = OAuthClient::new(config(&server));
    let error = client.refresh("   ").await.unwrap_err();
    assert_eq!(error.code(), "invalid_authorization_request");
    assert!(server.received_requests().await.unwrap().is_empty());
}

#[tokio::test]
async fn token_endpoint_error_is_mapped_without_leaking_tokens() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/token"))
        .respond_with(ResponseTemplate::new(400).set_body_json(serde_json::json!({
            "error": "invalid_grant",
            "error_description": "Authorization code expired"
        })))
        .expect(1)
        .mount(&server)
        .await;

    let client = OAuthClient::new(config(&server));
    let error = client
        .exchange_code("bad", "verifier", "http://127.0.0.1:4321/callback")
        .await
        .unwrap_err();
    assert_eq!(error.code(), "token_endpoint");
    let rendered = error.to_string();
    assert!(rendered.contains("400"));
    assert!(rendered.contains("invalid_grant"));
    assert!(!rendered.contains("access_token"));

    match error {
        souris_drive::OAuthError::TokenEndpoint { status, error, .. } => {
            assert_eq!(status, 400);
            assert_eq!(error, "invalid_grant");
        }
        other => panic!("unexpected error: {other:?}"),
    }
}

#[tokio::test]
async fn malformed_token_response_is_invalid_response() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/token"))
        .respond_with(ResponseTemplate::new(200).set_body_string("not-json"))
        .expect(1)
        .mount(&server)
        .await;

    let client = OAuthClient::new(config(&server));
    let error = client
        .exchange_code("code", "verifier", "http://127.0.0.1:4321/callback")
        .await
        .unwrap_err();
    assert_eq!(error.code(), "invalid_response");

    let error = client
        .exchange_code("code", "verifier", "https://example.com/callback")
        .await
        .unwrap_err();
    assert_eq!(error.code(), "invalid_redirect_uri");
}

use super::*;

#[test]
fn default_google_configuration_is_least_privilege() {
    let config = OAuthConfig::google("client.apps.googleusercontent.com");
    assert_eq!(config.auth_uri, GOOGLE_AUTH_URI);
    assert_eq!(config.token_uri, GOOGLE_TOKEN_URI);
    assert_eq!(config.scopes, vec![GOOGLE_DRIVE_FILE_SCOPE]);
    assert!(config
        .scopes
        .iter()
        .all(|scope| scope.ends_with("drive.file")));
}

#[test]
fn pkce_matches_rfc_7636_appendix_b_vector() {
    let pair = PkcePair::from_verifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
    assert_eq!(
        pair.challenge(),
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    );
}

#[test]
fn generated_pkce_verifier_has_required_shape() {
    let pair = PkcePair::generate();
    assert_eq!(pair.verifier().len(), 43);
    assert!(pair.verifier().len() >= 43 && pair.verifier().len() <= 128);
    assert!(pair
        .verifier()
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_')));
    assert!(!pair.verifier().contains('='));
    assert_eq!(
        URL_SAFE_NO_PAD.encode(Sha256::digest(pair.verifier().as_bytes())),
        pair.challenge()
    );
}

#[test]
fn pkce_debug_redacts_verifier() {
    let pair = PkcePair::from_verifier("super-secret-verifier");
    let debug = format!("{pair:?}");
    assert!(!debug.contains("super-secret-verifier"));
    assert!(debug.contains("<redacted>"));
    assert!(debug.contains(pair.challenge()));
}

#[test]
fn authorize_url_contains_offline_pkce_parameters() {
    let config = OAuthConfig::google("client-123");
    let pair = PkcePair::from_verifier("verifier-123");
    let url = build_authorize_url(
        &config,
        "http://127.0.0.1:53421/oauth/callback",
        "state-123",
        &pair,
    )
    .expect("authorize url");
    let pairs: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();

    assert_eq!(url.scheme(), "https");
    assert_eq!(pairs["client_id"], "client-123");
    assert_eq!(pairs["response_type"], "code");
    assert_eq!(pairs["access_type"], "offline");
    assert_eq!(pairs["prompt"], "consent");
    assert_eq!(pairs["code_challenge_method"], "S256");
    assert_eq!(pairs["code_challenge"], pair.challenge());
    assert_eq!(pairs["state"], "state-123");
    assert_eq!(pairs["scope"], GOOGLE_DRIVE_FILE_SCOPE);
    assert_eq!(
        pairs["redirect_uri"],
        "http://127.0.0.1:53421/oauth/callback"
    );
}

#[test]
fn authorize_url_joins_multiple_scopes() {
    let config = OAuthConfig::google("client").with_scopes(["scope.a", "scope.b"]);
    let pair = PkcePair::from_verifier("verifier");
    let url = build_authorize_url(&config, "http://localhost:8080/", "state", &pair)
        .expect("authorize url");
    let scope = url
        .query_pairs()
        .find(|(key, _)| key == "scope")
        .map(|(_, value)| value.into_owned());
    assert_eq!(scope.as_deref(), Some("scope.a scope.b"));
}

#[test]
fn authorize_url_rejects_empty_state_and_bad_auth_uri() {
    let mut config = OAuthConfig::google("client");
    let pair = PkcePair::from_verifier("verifier");
    assert_eq!(
        build_authorize_url(&config, "http://localhost:8080/", "", &pair)
            .unwrap_err()
            .code(),
        "invalid_authorization_request"
    );
    config.auth_uri = "not a url".to_owned();
    assert_eq!(
        build_authorize_url(&config, "http://localhost:8080/", "state", &pair)
            .unwrap_err()
            .code(),
        "invalid_config"
    );
}

#[test]
fn loopback_accepts_both_documented_hosts() {
    for uri in [
        "http://127.0.0.1:49152",
        "http://127.0.0.1:49152/oauth/callback?code=1",
        "http://localhost:8080/",
        "http://LOCALHOST:8080/callback",
    ] {
        assert!(validate_loopback_redirect(uri).is_ok(), "{uri}");
    }
}

#[test]
fn loopback_rejects_non_loopback_https_fragments_and_missing_port() {
    let cases = [
        ("https://127.0.0.1:8080/", "scheme"),
        ("http://example.com:8080/", "host"),
        ("http://[::1]:8080/", "host"),
        ("http://127.0.0.1/", "port"),
        ("http://localhost/", "port"),
        ("http://127.0.0.1:8080/#fragment", "fragment"),
        ("http://user@127.0.0.1:8080/", "userinfo"),
        ("not a url", "URL"),
    ];
    for (uri, expected) in cases {
        let error = validate_loopback_redirect(uri).expect_err(uri).to_string();
        assert!(
            error.contains(expected),
            "uri={uri} error={error} expected={expected}"
        );
    }
}

#[test]
fn token_set_expiry_helpers() {
    let now = OffsetDateTime::from_unix_timestamp(1_700_000_000).unwrap();
    let expired = TokenSet::bearer("token", None, Some(now), None);
    let future = TokenSet::bearer("token", None, Some(now + Duration::seconds(60)), None);
    let unknown = TokenSet::bearer("token", None, None, None);

    assert!(expired.is_expired(now));
    assert!(!future.is_expired(now));
    assert!(!unknown.is_expired(now));
    assert!(future.is_expired_with_skew(now, Duration::seconds(60)));
    assert!(!future.is_expired_with_skew(now, Duration::seconds(59)));
}

#[test]
fn token_set_debug_redacts_both_tokens() {
    let tokens = TokenSet::bearer(
        "access-secret",
        Some("refresh-secret".to_owned()),
        None,
        None,
    );
    let debug = format!("{tokens:?}");
    assert!(!debug.contains("access-secret"));
    assert!(!debug.contains("refresh-secret"));
    assert_eq!(debug.matches("<redacted>").count(), 2);
}

#[test]
fn with_refresh_preserves_omitted_refresh_token_and_scope() {
    let old = TokenSet::bearer(
        "old-access",
        Some("refresh-1".to_owned()),
        None,
        Some("drive.file".to_owned()),
    );
    let refreshed = TokenSet::bearer("new-access", None, None, None);
    let combined = old.with_refresh(refreshed);
    assert_eq!(combined.access_token, "new-access");
    assert_eq!(combined.refresh_token.as_deref(), Some("refresh-1"));
    assert_eq!(combined.scope.as_deref(), Some("drive.file"));
    assert_eq!(combined.token_type, "Bearer");

    let explicit = old.with_refresh(TokenSet::bearer(
        "new",
        Some("refresh-2".to_owned()),
        None,
        None,
    ));
    assert_eq!(explicit.refresh_token.as_deref(), Some("refresh-2"));
}

#[test]
fn token_forms_have_expected_grants_and_optional_secret() {
    let config = OAuthConfig::google("client");
    let exchange = TokenExchangeForm::new(&config, "code", "verifier", "http://localhost:1/");
    assert_eq!(exchange.grant_type, "authorization_code");
    assert_eq!(exchange.client_id, "client");
    assert_eq!(exchange.code, "code");
    assert_eq!(exchange.code_verifier, "verifier");
    assert_eq!(exchange.client_secret, None);

    let refresh = RefreshTokenForm::new(&config, "refresh-value")
        .with_client_secret(Some("client-secret-value"));
    assert_eq!(refresh.grant_type, "refresh_token");
    assert_eq!(refresh.refresh_token, "refresh-value");
    assert_eq!(refresh.client_secret, Some("client-secret-value"));

    let sensitive_exchange = TokenExchangeForm::new(
        &config,
        "code-value",
        "verifier-value",
        "http://localhost:1/",
    )
    .with_client_secret(Some("client-secret-value"));
    let exchange_debug = format!("{sensitive_exchange:?}");
    assert!(!exchange_debug.contains("code-value"));
    assert!(!exchange_debug.contains("verifier-value"));
    assert!(!exchange_debug.contains("client-secret-value"));
    assert_eq!(exchange_debug.matches("<redacted>").count(), 3);

    let refresh_debug = format!("{refresh:?}");
    assert!(!refresh_debug.contains("refresh-value"));
    assert!(!refresh_debug.contains("client-secret-value"));
    assert_eq!(refresh_debug.matches("<redacted>").count(), 2);
}

#[test]
fn token_response_parsing_is_deterministic_with_an_explicit_now() {
    let now = OffsetDateTime::from_unix_timestamp(1_700_000_000).unwrap();
    let tokens = parse_token_response(
        br#"{"access_token":"a","expires_in":3600,"scope":"s","token_type":"Bearer"}"#,
        now,
    )
    .unwrap();
    assert_eq!(tokens.expires_at, Some(now + Duration::seconds(3600)));
    assert_eq!(tokens.scope.as_deref(), Some("s"));

    let missing_type = parse_token_response(br#"{"access_token":"a"}"#, now).unwrap();
    assert_eq!(missing_type.token_type, "Bearer");
    assert_eq!(missing_type.expires_at, None);
}

#[tokio::test]
async fn revocation_posts_the_token_without_exposing_it_in_errors() {
    use wiremock::matchers::{body_string_contains, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/revoke"))
        .and(body_string_contains("token=refresh-secret"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&server)
        .await;

    let client = OAuthClient::new(OAuthConfig::google("client"));
    client
        .revoke_token_at("refresh-secret", &format!("{}/revoke", server.uri()))
        .await
        .unwrap();

    Mock::given(method("POST"))
        .and(path("/revoke-fail"))
        .respond_with(ResponseTemplate::new(400).set_body_json(serde_json::json!({
            "error": "invalid_token"
        })))
        .expect(1)
        .mount(&server)
        .await;
    let error = client
        .revoke_token_at("refresh-secret", &format!("{}/revoke-fail", server.uri()))
        .await
        .unwrap_err();
    assert!(!error.to_string().contains("refresh-secret"));
}

#[test]
fn token_response_errors_are_redacted_and_stable() {
    let error = token_endpoint_error(
        400,
        br#"{"error":"invalid_grant","error_description":"bad code"}"#,
    );
    assert_eq!(error.code(), "token_endpoint");
    assert!(error.to_string().contains("invalid_grant"));
    assert!(!error.to_string().contains("access_token"));
}

//! OAuth 2.0 authorization-code flow with PKCE for installed applications.
//!
//! The module deliberately has no persistence: the host application owns the
//! secure storage and passes tokens back into this crate. Token values are
//! redacted from [`std::fmt::Debug`] output.

use std::fmt;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use rand::RngExt as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use time::{Duration, OffsetDateTime};
use url::Url;

/// Google's OAuth authorization endpoint.
pub const GOOGLE_AUTH_URI: &str = "https://accounts.google.com/o/oauth2/v2/auth";
/// Google's OAuth token endpoint.
pub const GOOGLE_TOKEN_URI: &str = "https://oauth2.googleapis.com/token";
/// Google's OAuth token revocation endpoint.
pub const GOOGLE_REVOKE_URI: &str = "https://oauth2.googleapis.com/revoke";
/// Google's least-privilege Drive scope for files created or opened by an app.
pub const GOOGLE_DRIVE_FILE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file";

/// OAuth client configuration.
///
/// The defaults target Google Drive and request only `drive.file`, so an app
/// can manage its own files without asking for access to a user's entire Drive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthConfig {
    /// OAuth client id issued by Google.
    pub client_id: String,
    /// Authorization endpoint.
    pub auth_uri: String,
    /// Token endpoint.
    pub token_uri: String,
    /// Requested OAuth scopes.
    pub scopes: Vec<String>,
}

impl OAuthConfig {
    /// Creates a Google Drive configuration for `client_id`.
    pub fn google(client_id: impl Into<String>) -> Self {
        Self {
            client_id: client_id.into(),
            auth_uri: GOOGLE_AUTH_URI.to_owned(),
            token_uri: GOOGLE_TOKEN_URI.to_owned(),
            scopes: vec![GOOGLE_DRIVE_FILE_SCOPE.to_owned()],
        }
    }

    /// Replaces the requested scopes.
    pub fn with_scopes<I, S>(mut self, scopes: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        self.scopes = scopes.into_iter().map(Into::into).collect();
        self
    }
}

/// A PKCE verifier and its S256 challenge.
///
/// The verifier is a base64url (no padding) encoding of 32 random bytes. That
/// yields a 43-character verifier, well inside the RFC 7636 range of 43–128
/// characters, and preserves full entropy because 32 bytes encode exactly.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PkcePair {
    verifier: String,
    challenge: String,
}

impl fmt::Debug for PkcePair {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("PkcePair")
            .field("verifier", &"<redacted>")
            .field("challenge", &self.challenge)
            .finish()
    }
}

impl PkcePair {
    /// Generates a fresh PKCE verifier and S256 challenge using the OS RNG.
    pub fn generate() -> Self {
        let mut bytes = [0_u8; 32];
        rand::rng().fill(&mut bytes);
        Self::from_verifier(URL_SAFE_NO_PAD.encode(bytes))
    }

    /// Builds a pair from an existing verifier.
    ///
    /// This is primarily useful for RFC 7636 interoperability tests and for
    /// hosts that persist a verifier during a short-lived authorization flow.
    pub fn from_verifier(verifier: impl Into<String>) -> Self {
        let verifier = verifier.into();
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        Self {
            verifier,
            challenge,
        }
    }

    /// The base64url-encoded code verifier.
    pub fn verifier(&self) -> &str {
        &self.verifier
    }

    /// The base64url-encoded S256 code challenge.
    pub fn challenge(&self) -> &str {
        &self.challenge
    }

    /// The only challenge method supported by this module.
    pub const fn challenge_method(&self) -> &'static str {
        "S256"
    }
}

/// A bearer token response plus the absolute expiry time.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct TokenSet {
    /// Bearer access token.
    pub access_token: String,
    /// Refresh token, when the authorization server issued one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refresh_token: Option<String>,
    /// Absolute access-token expiry. `None` means the server did not say.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "time::serde::rfc3339::option"
    )]
    pub expires_at: Option<OffsetDateTime>,
    /// Granted scopes, space-separated by Google.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    /// Token type; Google returns `Bearer`.
    #[serde(default = "default_token_type")]
    pub token_type: String,
}

fn default_token_type() -> String {
    "Bearer".to_owned()
}

impl fmt::Debug for TokenSet {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("TokenSet")
            .field("access_token", &"<redacted>")
            .field(
                "refresh_token",
                &self.refresh_token.as_ref().map(|_| "<redacted>"),
            )
            .field("expires_at", &self.expires_at)
            .field("scope", &self.scope)
            .field("token_type", &self.token_type)
            .finish()
    }
}

impl TokenSet {
    /// Creates a token set with the default `Bearer` token type.
    pub fn bearer(
        access_token: impl Into<String>,
        refresh_token: Option<String>,
        expires_at: Option<OffsetDateTime>,
        scope: Option<String>,
    ) -> Self {
        Self {
            access_token: access_token.into(),
            refresh_token,
            expires_at,
            scope,
            token_type: default_token_type(),
        }
    }

    /// Returns `true` when an expiry is known and is at or before `now`.
    ///
    /// Tokens without a known expiry are treated as usable; the server remains
    /// the authority and a `401` will surface through the Drive client.
    pub fn is_expired(&self, now: OffsetDateTime) -> bool {
        self.expires_at.is_some_and(|expiry| expiry <= now)
    }

    /// Returns `true` when the token expires within `skew` of `now`.
    pub fn is_expired_with_skew(&self, now: OffsetDateTime, skew: Duration) -> bool {
        self.expires_at
            .is_some_and(|expiry| expiry <= now.saturating_add(skew))
    }

    /// Applies a refresh response while preserving fields the server omitted.
    ///
    /// Google commonly omits `refresh_token` on refresh. It must not be lost,
    /// because the next refresh would otherwise require a new consent flow.
    /// The scope/type fall back to the previous values too.
    pub fn with_refresh(&self, refreshed: TokenSet) -> TokenSet {
        let mut next = refreshed;
        if next.refresh_token.is_none() {
            next.refresh_token.clone_from(&self.refresh_token);
        }
        if next.scope.is_none() {
            next.scope.clone_from(&self.scope);
        }
        if next.token_type.trim().is_empty() {
            next.token_type.clone_from(&self.token_type);
        }
        next
    }

    /// Replaces the refresh token, returning the updated set.
    pub fn with_refresh_token(mut self, refresh_token: impl Into<String>) -> Self {
        self.refresh_token = Some(refresh_token.into());
        self
    }
}

/// Form sent to the token endpoint to exchange an authorization code.
#[derive(Clone, Copy, Serialize)]
pub struct TokenExchangeForm<'a> {
    /// OAuth client id.
    pub client_id: &'a str,
    /// Authorization code from the loopback redirect.
    pub code: &'a str,
    /// PKCE verifier matching the challenge sent to the browser.
    pub code_verifier: &'a str,
    /// Redirect URI registered with the authorization request.
    pub redirect_uri: &'a str,
    /// OAuth grant type.
    pub grant_type: &'static str,
    /// Optional installed-app client secret. Google does not require one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_secret: Option<&'a str>,
}

impl<'a> TokenExchangeForm<'a> {
    /// Builds an authorization-code exchange form.
    pub fn new(
        config: &'a OAuthConfig,
        code: &'a str,
        code_verifier: &'a str,
        redirect_uri: &'a str,
    ) -> Self {
        Self {
            client_id: &config.client_id,
            code,
            code_verifier,
            redirect_uri,
            grant_type: "authorization_code",
            client_secret: None,
        }
    }

    /// Adds an optional client secret.
    pub fn with_client_secret(mut self, client_secret: Option<&'a str>) -> Self {
        self.client_secret = client_secret;
        self
    }
}

impl fmt::Debug for TokenExchangeForm<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("TokenExchangeForm")
            .field("client_id", &self.client_id)
            .field("code", &"<redacted>")
            .field("code_verifier", &"<redacted>")
            .field("redirect_uri", &self.redirect_uri)
            .field("grant_type", &self.grant_type)
            .field(
                "client_secret",
                &self.client_secret.as_ref().map(|_| "<redacted>"),
            )
            .finish()
    }
}

/// Form sent to the token endpoint to refresh an access token.
#[derive(Clone, Copy, Serialize)]
pub struct RefreshTokenForm<'a> {
    /// OAuth client id.
    pub client_id: &'a str,
    /// Long-lived refresh token.
    pub refresh_token: &'a str,
    /// OAuth grant type.
    pub grant_type: &'static str,
    /// Optional installed-app client secret.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_secret: Option<&'a str>,
}

impl<'a> RefreshTokenForm<'a> {
    /// Builds a refresh-token form.
    pub fn new(config: &'a OAuthConfig, refresh_token: &'a str) -> Self {
        Self {
            client_id: &config.client_id,
            refresh_token,
            grant_type: "refresh_token",
            client_secret: None,
        }
    }

    /// Adds an optional client secret.
    pub fn with_client_secret(mut self, client_secret: Option<&'a str>) -> Self {
        self.client_secret = client_secret;
        self
    }
}

impl fmt::Debug for RefreshTokenForm<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("RefreshTokenForm")
            .field("client_id", &self.client_id)
            .field("refresh_token", &"<redacted>")
            .field("grant_type", &self.grant_type)
            .field(
                "client_secret",
                &self.client_secret.as_ref().map(|_| "<redacted>"),
            )
            .finish()
    }
}

/// Errors produced while constructing authorization requests or talking to the
/// token endpoint.
#[derive(Debug, thiserror::Error)]
pub enum OAuthError {
    /// The configured endpoint or client id is not usable.
    #[error("invalid OAuth configuration: {0}")]
    InvalidConfig(String),
    /// The loopback redirect URI violates the installed-app rules.
    #[error("invalid loopback redirect URI: {0}")]
    InvalidRedirectUri(String),
    /// A state value or PKCE challenge is missing.
    #[error("invalid authorization request: {0}")]
    InvalidAuthorizationRequest(String),
    /// Transport failure while contacting the token endpoint.
    #[error("token request failed: {0}")]
    Http(#[from] reqwest::Error),
    /// The token endpoint returned an OAuth error response.
    #[error("token endpoint returned {status}: {error}{description}")]
    TokenEndpoint {
        /// HTTP status code.
        status: u16,
        /// Stable OAuth error code such as `invalid_grant`.
        error: String,
        /// Optional human-readable suffix, including a leading colon/space.
        description: String,
    },
    /// The token endpoint response was not a usable token document.
    #[error("invalid token response: {0}")]
    InvalidResponse(String),
}

impl OAuthError {
    /// Stable, lower-snake-case code for UI/logging.
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidConfig(_) => "invalid_config",
            Self::InvalidRedirectUri(_) => "invalid_redirect_uri",
            Self::InvalidAuthorizationRequest(_) => "invalid_authorization_request",
            Self::Http(_) => "http",
            Self::TokenEndpoint { .. } => "token_endpoint",
            Self::InvalidResponse(_) => "invalid_response",
        }
    }
}

/// Builds an authorization URL for Google's installed-app flow.
///
/// The URL always includes `access_type=offline`, `prompt=consent`, a PKCE
/// S256 challenge, and the requested scopes joined with spaces.
pub fn build_authorize_url(
    config: &OAuthConfig,
    redirect_uri: &str,
    state: &str,
    pkce: &PkcePair,
) -> Result<Url, OAuthError> {
    if config.client_id.trim().is_empty() {
        return Err(OAuthError::InvalidConfig(
            "client_id must not be empty".to_owned(),
        ));
    }
    if state.trim().is_empty() {
        return Err(OAuthError::InvalidAuthorizationRequest(
            "state must not be empty".to_owned(),
        ));
    }
    if pkce.challenge().is_empty() {
        return Err(OAuthError::InvalidAuthorizationRequest(
            "PKCE challenge must not be empty".to_owned(),
        ));
    }
    let redirect = validate_loopback_redirect(redirect_uri)?;
    let mut url = Url::parse(&config.auth_uri)
        .map_err(|error| OAuthError::InvalidConfig(format!("auth_uri: {error}")))?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err(OAuthError::InvalidConfig(
            "auth_uri must use http or https".to_owned(),
        ));
    }

    url.query_pairs_mut()
        .append_pair("client_id", &config.client_id)
        .append_pair("redirect_uri", redirect.as_str())
        .append_pair("response_type", "code")
        .append_pair("scope", &config.scopes.join(" "))
        .append_pair("state", state)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent")
        .append_pair("code_challenge", pkce.challenge())
        .append_pair("code_challenge_method", pkce.challenge_method());
    Ok(url)
}

/// Validates a loopback redirect URI for the installed-app flow.
///
/// Only `http://127.0.0.1:<port>` and `http://localhost:<port>` are accepted.
/// Fragments, userinfo, other hosts (including `::1`), and URLs without an
/// explicit port are rejected. Paths and query strings are preserved.
pub fn validate_loopback_redirect(redirect_uri: &str) -> Result<Url, OAuthError> {
    let url = Url::parse(redirect_uri)
        .map_err(|error| OAuthError::InvalidRedirectUri(error.to_string()))?;
    if url.scheme() != "http" {
        return Err(OAuthError::InvalidRedirectUri(
            "scheme must be http".to_owned(),
        ));
    }
    if url.fragment().is_some() {
        return Err(OAuthError::InvalidRedirectUri(
            "fragments are not allowed".to_owned(),
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(OAuthError::InvalidRedirectUri(
            "userinfo is not allowed".to_owned(),
        ));
    }
    match url.host_str() {
        Some("127.0.0.1" | "localhost") => {}
        Some(host) => {
            return Err(OAuthError::InvalidRedirectUri(format!(
                "host must be 127.0.0.1 or localhost, got {host}"
            )));
        }
        None => {
            return Err(OAuthError::InvalidRedirectUri("missing host".to_owned()));
        }
    }
    if url.port().is_none() {
        return Err(OAuthError::InvalidRedirectUri(
            "an explicit port is required".to_owned(),
        ));
    }
    Ok(url)
}

/// Async OAuth client for token exchange and refresh.
#[derive(Clone)]
pub struct OAuthClient {
    http: reqwest::Client,
    config: OAuthConfig,
    client_secret: Option<String>,
}

impl fmt::Debug for OAuthClient {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("OAuthClient")
            .field("config", &self.config)
            .field(
                "client_secret",
                &self.client_secret.as_ref().map(|_| "<redacted>"),
            )
            .finish_non_exhaustive()
    }
}

impl OAuthClient {
    /// Creates a client with a default reqwest HTTP client.
    pub fn new(config: OAuthConfig) -> Self {
        Self {
            http: reqwest::Client::new(),
            config,
            client_secret: None,
        }
    }

    /// Creates a client using a caller-provided HTTP client.
    pub fn with_http_client(config: OAuthConfig, http: reqwest::Client) -> Self {
        Self {
            http,
            config,
            client_secret: None,
        }
    }

    /// Adds an installed-app client secret.
    pub fn with_client_secret(mut self, client_secret: impl Into<String>) -> Self {
        self.client_secret = Some(client_secret.into());
        self
    }

    /// Borrows the effective configuration.
    pub fn config(&self) -> &OAuthConfig {
        &self.config
    }

    /// Exchanges an authorization code for tokens.
    pub async fn exchange_code(
        &self,
        code: &str,
        code_verifier: &str,
        redirect_uri: &str,
    ) -> Result<TokenSet, OAuthError> {
        validate_loopback_redirect(redirect_uri)?;
        let form = TokenExchangeForm::new(&self.config, code, code_verifier, redirect_uri)
            .with_client_secret(self.client_secret.as_deref());
        self.post_token(&form).await
    }

    /// Exchanges a refresh token for a new access token.
    pub async fn refresh(&self, refresh_token: &str) -> Result<TokenSet, OAuthError> {
        if refresh_token.trim().is_empty() {
            return Err(OAuthError::InvalidAuthorizationRequest(
                "refresh_token must not be empty".to_owned(),
            ));
        }
        let form = RefreshTokenForm::new(&self.config, refresh_token)
            .with_client_secret(self.client_secret.as_deref());
        self.post_token(&form).await
    }

    /// Revokes a refresh (or access) token at Google's revocation endpoint.
    pub async fn revoke_token(&self, token: &str) -> Result<(), OAuthError> {
        self.revoke_token_at(token, GOOGLE_REVOKE_URI).await
    }

    /// Revokes a token at an injected endpoint, primarily for host tests.
    pub async fn revoke_token_at(&self, token: &str, revoke_uri: &str) -> Result<(), OAuthError> {
        if token.trim().is_empty() {
            return Err(OAuthError::InvalidAuthorizationRequest(
                "token must not be empty".to_owned(),
            ));
        }
        let url = Url::parse(revoke_uri)
            .map_err(|error| OAuthError::InvalidConfig(format!("revoke_uri: {error}")))?;
        let response = self
            .http
            .post(url)
            .header(reqwest::header::ACCEPT, "application/json")
            .form(&[("token", token)])
            .send()
            .await?;
        let status = response.status();
        if status.is_success() {
            return Ok(());
        }
        let body = response.bytes().await?;
        Err(token_endpoint_error(status.as_u16(), &body))
    }

    async fn post_token<T>(&self, form: &T) -> Result<TokenSet, OAuthError>
    where
        T: Serialize + ?Sized,
    {
        let token_uri = Url::parse(&self.config.token_uri)
            .map_err(|error| OAuthError::InvalidConfig(format!("token_uri: {error}")))?;
        let response = self
            .http
            .post(token_uri)
            .header(reqwest::header::ACCEPT, "application/json")
            .form(form)
            .send()
            .await?;
        let status = response.status();
        let body = response.bytes().await?;
        if !status.is_success() {
            return Err(token_endpoint_error(status.as_u16(), &body));
        }
        parse_token_response(&body, OffsetDateTime::now_utc())
    }
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: Option<i64>,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    token_type: Option<String>,
}

fn parse_token_response(body: &[u8], now: OffsetDateTime) -> Result<TokenSet, OAuthError> {
    let response: TokenResponse = serde_json::from_slice(body)
        .map_err(|error| OAuthError::InvalidResponse(error.to_string()))?;
    if response.access_token.trim().is_empty() {
        return Err(OAuthError::InvalidResponse(
            "access_token is empty".to_owned(),
        ));
    }
    let expires_at = response.expires_in.map(|seconds| {
        let seconds = seconds.max(0);
        now.saturating_add(Duration::seconds(seconds))
    });
    Ok(TokenSet {
        access_token: response.access_token,
        refresh_token: response.refresh_token,
        expires_at,
        scope: response.scope,
        token_type: response
            .token_type
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(default_token_type),
    })
}

#[derive(Debug, Deserialize)]
struct TokenErrorResponse {
    error: String,
    #[serde(default)]
    error_description: Option<String>,
}

fn token_endpoint_error(status: u16, body: &[u8]) -> OAuthError {
    match serde_json::from_slice::<TokenErrorResponse>(body) {
        Ok(error) => {
            let description = error
                .error_description
                .filter(|value| !value.trim().is_empty())
                .map(|value| format!(" ({value})"))
                .unwrap_or_default();
            OAuthError::TokenEndpoint {
                status,
                error: error.error,
                description,
            }
        }
        Err(_) => OAuthError::TokenEndpoint {
            status,
            error: "unknown_error".to_owned(),
            description: String::new(),
        },
    }
}

#[cfg(test)]
mod tests {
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
}

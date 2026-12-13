use std::io::{Read as _, Write as _};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use rand::RngExt as _;
use souris_drive::{build_authorize_url, OAuthClient, OAuthConfig, PkcePair};
use url::Url;

use super::error::{DriveFailure, DRIVE_ERROR, OAUTH_CANCELLED};

include!(concat!(env!("OUT_DIR"), "/google_oauth_defaults.rs"));

pub(crate) const CALLBACK_PATH: &str = "/oauth/callback";
const CALLBACK_TIMEOUT: Duration = Duration::from_secs(300);
const MAX_REQUEST_BYTES: usize = 16 * 1024;

pub(crate) fn default_google_client_id() -> Option<String> {
    DEFAULT_GOOGLE_CLIENT_ID.map(str::to_owned)
}

pub(crate) fn default_google_client_secret() -> Option<String> {
    DEFAULT_GOOGLE_CLIENT_SECRET.map(str::to_owned)
}

pub(crate) fn oauth_client(client_id: String, client_secret: Option<&str>) -> OAuthClient {
    let client = OAuthClient::new(OAuthConfig::google(client_id));
    match client_secret {
        Some(secret) => client.with_client_secret(secret),
        None => client,
    }
}

pub(crate) trait BrowserOpener: Send + Sync {
    fn open(&self, url: &str) -> Result<(), String>;
}

pub(crate) struct SystemBrowserOpener;

pub(crate) fn validate_browser_url(raw_url: &str) -> Result<(), String> {
    let parsed = Url::parse(raw_url).map_err(|error| error.to_string())?;
    if parsed.scheme() != "https" {
        return Err("OAuth URL must use https".to_owned());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("OAuth URL must not contain credentials".to_owned());
    }
    if parsed.host_str() != Some("accounts.google.com") {
        return Err("OAuth URL host is not allowed".to_owned());
    }
    Ok(())
}

impl BrowserOpener for SystemBrowserOpener {
    fn open(&self, url: &str) -> Result<(), String> {
        validate_browser_url(url)?;
        open::that(url).map_err(|error| error.to_string())
    }
}

pub(crate) struct LoopbackListener {
    listener: TcpListener,
    port: u16,
}

pub(crate) struct PendingCallback {
    code: String,
    stream: TcpStream,
}

impl std::fmt::Debug for PendingCallback {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("PendingCallback")
            .field("code", &"<redacted>")
            .finish_non_exhaustive()
    }
}

impl PendingCallback {
    pub(crate) fn code(&self) -> &str {
        &self.code
    }

    pub(crate) fn finish_success(mut self) {
        let body = branded_success_page();
        respond_page(&mut self.stream, 200, &body);
    }

    pub(crate) fn finish_error(mut self, code: &str) {
        let body = branded_error_page(code);
        respond_page(&mut self.stream, 200, &body);
    }
}

impl LoopbackListener {
    pub(crate) fn bind() -> Result<Self, DriveFailure> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|error| {
            DriveFailure::io(format!(
                "failed to start the OAuth callback listener: {error}"
            ))
        })?;
        listener.set_nonblocking(true).map_err(|error| {
            DriveFailure::io(format!(
                "failed to configure the OAuth callback listener: {error}"
            ))
        })?;
        let port = listener
            .local_addr()
            .map_err(|error| {
                DriveFailure::io(format!(
                    "failed to read the OAuth callback address: {error}"
                ))
            })?
            .port();
        Ok(Self { listener, port })
    }

    #[cfg(test)]
    pub(crate) fn port(&self) -> u16 {
        self.port
    }

    pub(crate) fn redirect_uri(&self) -> String {
        format!("http://127.0.0.1:{}{CALLBACK_PATH}", self.port)
    }

    pub(crate) fn wait_for_code(
        self,
        expected_state: &str,
        timeout: Duration,
    ) -> Result<PendingCallback, DriveFailure> {
        let deadline = Instant::now() + timeout;
        loop {
            if Instant::now() >= deadline {
                return Err(DriveFailure::new(
                    OAUTH_CANCELLED,
                    "the Google authorization flow timed out",
                ));
            }
            match self.listener.accept() {
                Ok((mut stream, _address)) => {
                    let request = read_request(&mut stream);
                    let Some(host) = request_host(&request) else {
                        respond(&mut stream, 400, "Bad request");
                        continue;
                    };
                    if !host_is_loopback(host, self.port) {
                        respond(&mut stream, 400, "Bad request");
                        continue;
                    }
                    let Some(target) = request_target(&request) else {
                        respond(&mut stream, 400, "Bad request");
                        continue;
                    };
                    let Ok(url) = Url::parse(&format!("http://127.0.0.1{target}")) else {
                        respond(&mut stream, 400, "Bad request");
                        continue;
                    };
                    if url.path() != CALLBACK_PATH {
                        respond(&mut stream, 404, "Not found");
                        continue;
                    }
                    let params = parse_callback_query(url.query().unwrap_or_default());
                    let state_matches = params.state.as_deref().is_some_and(|state| {
                        constant_time_eq(state.as_bytes(), expected_state.as_bytes())
                    });
                    if !state_matches {
                        // Ignore forged callbacks but keep the listener alive so a
                        // legitimate browser callback can still complete the flow.
                        respond(&mut stream, 400, "Authorization state mismatch");
                        continue;
                    }
                    if let Some(error) = params.error {
                        let body = branded_error_page(OAUTH_CANCELLED);
                        respond_page(&mut stream, 200, &body);
                        return Err(DriveFailure::new(
                            OAUTH_CANCELLED,
                            format!("Google returned an authorization error: {error}"),
                        ));
                    }
                    let Some(code) = params.code.filter(|code| !code.trim().is_empty()) else {
                        let body = branded_error_page(OAUTH_CANCELLED);
                        respond_page(&mut stream, 200, &body);
                        return Err(DriveFailure::new(
                            OAUTH_CANCELLED,
                            "the OAuth callback did not contain an authorization code",
                        ));
                    };
                    // Hold the response open until the caller has completed the
                    // token exchange, keychain write, and settings updates.
                    return Ok(PendingCallback { code, stream });
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(error) => {
                    return Err(DriveFailure::io(format!(
                        "failed while waiting for the OAuth callback: {error}"
                    )));
                }
            }
        }
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct CallbackParams {
    pub(crate) state: Option<String>,
    pub(crate) code: Option<String>,
    pub(crate) error: Option<String>,
}

pub(crate) fn parse_callback_query(query: &str) -> CallbackParams {
    let mut params = CallbackParams::default();
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        match key.as_ref() {
            "state" => params.state = Some(value.into_owned()),
            "code" => params.code = Some(value.into_owned()),
            "error" => params.error = Some(value.into_owned()),
            _ => {}
        }
    }
    params
}

pub(crate) fn random_state() -> String {
    let mut bytes = [0_u8; 32];
    rand::rng().fill(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

pub(crate) fn authorization_url(
    client_id: &str,
    redirect_uri: &str,
    state: &str,
    pkce: &PkcePair,
) -> Result<Url, DriveFailure> {
    build_authorize_url(&OAuthConfig::google(client_id), redirect_uri, state, pkce)
        .map_err(|error| DriveFailure::new(DRIVE_ERROR, error.to_string()))
}

pub(crate) fn default_callback_timeout() -> Duration {
    CALLBACK_TIMEOUT
}

fn read_request(stream: &mut TcpStream) -> Vec<u8> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut request = Vec::new();
    let mut chunk = [0_u8; 1024];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(read) => {
                request.extend_from_slice(&chunk[..read]);
                if request.windows(4).any(|window| window == b"\r\n\r\n")
                    || request.len() >= MAX_REQUEST_BYTES
                {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    request
}

fn request_target(request: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(request).ok()?;
    let line = text.lines().next()?;
    let mut parts = line.split_whitespace();
    let method = parts.next()?;
    if method != "GET" {
        return None;
    }
    parts.next().map(str::to_owned)
}

fn request_host(request: &[u8]) -> Option<&str> {
    let text = std::str::from_utf8(request).ok()?;
    for line in text.lines().skip(1) {
        if line.is_empty() || line == "\r" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("host") {
                return Some(value.trim());
            }
        }
    }
    None
}

fn host_is_loopback(host: &str, port: u16) -> bool {
    host.trim()
        .eq_ignore_ascii_case(&format!("127.0.0.1:{port}"))
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    let mut difference = left.len() ^ right.len();
    for index in 0..left.len().max(right.len()) {
        let left = left.get(index).copied().unwrap_or(0);
        let right = right.get(index).copied().unwrap_or(0);
        difference |= usize::from(left ^ right);
    }
    difference == 0
}

fn escape_html(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&#39;"),
            _ => escaped.push(character),
        }
    }
    escaped
}

const PAGE_STYLE: &str = r#"
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        font-family: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
        color: #21232a;
        background:
          radial-gradient(circle at 15% 10%, rgba(147, 39, 255, 0.16), transparent 42%),
          radial-gradient(circle at 85% 90%, rgba(0, 181, 255, 0.18), transparent 46%),
          #f8faff;
        user-select: none;
        -webkit-user-select: none;
      }
      main {
        width: min(420px, 100%);
        background: #ffffff;
        border: 1px solid #e4e8f5;
        border-radius: 18px;
        box-shadow: 0 24px 60px rgba(33, 35, 42, 0.16);
        overflow: hidden;
        text-align: center;
      }
      .accent { height: 6px; background: linear-gradient(90deg, #9327ff, #00b5ff); }
      .content { padding: 36px 32px 32px; }
      .brand {
        margin: 0 0 22px;
        font-size: 0.8rem;
        font-weight: 700;
        letter-spacing: 0.16em;
        text-transform: uppercase;
        color: #7e1fe0;
      }
      .mark {
        width: 56px;
        height: 56px;
        margin: 0 auto 20px;
        display: grid;
        place-items: center;
        border-radius: 50%;
        font-size: 1.6rem;
        font-weight: 700;
        color: #ffffff;
        background: linear-gradient(135deg, #9327ff, #00b5ff);
      }
      .mark.error { background: linear-gradient(135deg, #fb006d, #9327ff); }
      h1 { margin: 0 0 12px; font-size: 1.35rem; line-height: 1.3; }
      p { margin: 0; color: #54596e; font-size: 0.95rem; line-height: 1.6; }
      .hint { margin-top: 22px; color: #656a80; font-size: 0.85rem; }
      code {
        display: inline-block;
        margin-top: 18px;
        padding: 7px 11px;
        border-radius: 8px;
        background: #f3ebff;
        color: #6a1cbd;
        font-family: "JetBrains Mono", ui-monospace, monospace;
        font-size: 0.8rem;
      }
"#;

const PAGE_SCRIPT: &str = r#"<script>
(() => {
  try { window.history.replaceState(null, "", "/oauth/callback"); } catch (_) {}
  try { window.close(); } catch (_) {}
})();
</script>"#;

fn branded_page(
    title: &str,
    heading: &str,
    message: &str,
    code: Option<&str>,
    success: bool,
) -> String {
    let mark = if success { "&#10003;" } else { "!" };
    let mark_class = if success { "mark" } else { "mark error" };
    let code_block = code
        .map(|code| format!("<code>{}</code>", escape_html(code)))
        .unwrap_or_default();
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
         <title>{}</title><style>{PAGE_STYLE}</style></head>\
         <body><main><div class=\"accent\"></div><div class=\"content\">\
         <p class=\"brand\">SourisBoard</p>\
         <div class=\"{mark_class}\" aria-hidden=\"true\">{mark}</div>\
         <h1>{}</h1><p>{}</p>{code_block}\
         <p class=\"hint\">You can close this window / Return to SourisBoard</p>\
         </div></main>{PAGE_SCRIPT}</body></html>",
        escape_html(title),
        escape_html(heading),
        escape_html(message),
    )
}

fn branded_success_page() -> String {
    branded_page(
        "SourisBoard connected",
        "SourisBoard is connected",
        "Google Drive is ready. Your notes will sync with the account you just authorized.",
        None,
        true,
    )
}

fn branded_error_page(code: &str) -> String {
    branded_page(
        "SourisBoard connection failed",
        "Could not connect to Google Drive",
        "The authorization could not be completed. Return to SourisBoard and try again.",
        Some(code),
        false,
    )
}

fn respond(stream: &mut TcpStream, status: u16, message: &str) {
    let body = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>SourisBoard Drive</title></head>\
         <body><p>{}</p></body></html>",
        escape_html(message)
    );
    respond_page(stream, status, &body);
}

fn respond_page(stream: &mut TcpStream, status: u16, body: &str) {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        _ => "Error",
    };
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nPragma: no-cache\r\nConnection: close\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use super::*;

    #[test]
    fn callback_query_is_percent_decoded_and_order_independent() {
        let params = parse_callback_query(
            "state=state-1&code=4%2Fabc%2Bdef&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.file",
        );
        assert_eq!(params.state.as_deref(), Some("state-1"));
        assert_eq!(params.code.as_deref(), Some("4/abc+def"));
        assert_eq!(params.error, None);
    }

    #[test]
    fn callback_query_handles_empty_unknown_and_duplicate_parameters() {
        assert_eq!(parse_callback_query(""), CallbackParams::default());
        let params = parse_callback_query("unknown=value&state=first&state=second&code=&error=");
        assert_eq!(params.state.as_deref(), Some("second"));
        assert_eq!(params.code.as_deref(), Some(""));
        assert_eq!(params.error.as_deref(), Some(""));
    }

    #[test]
    fn callback_error_is_reported() {
        let params = parse_callback_query("error=access_denied&state=state-2");
        assert_eq!(params.state.as_deref(), Some("state-2"));
        assert_eq!(params.error.as_deref(), Some("access_denied"));
        assert_eq!(params.code, None);
    }

    #[test]
    fn callback_target_requires_a_get_request() {
        assert_eq!(
            request_target(b"GET /oauth/callback?code=1 HTTP/1.1\r\n\r\n").as_deref(),
            Some("/oauth/callback?code=1")
        );
        assert_eq!(
            request_target(b"POST /oauth/callback HTTP/1.1\r\n\r\n"),
            None
        );
    }

    #[test]
    fn success_response_is_sent_only_after_the_caller_finishes() {
        let listener = LoopbackListener::bind().unwrap();
        let redirect = listener.redirect_uri();
        let (port, receiver, handle) = wait_in_thread(listener, "expected-state");
        assert!(redirect.starts_with(&format!("http://127.0.0.1:{port}/oauth/callback")));

        let mut client = send_callback(port, "/oauth/callback?state=expected-state&code=code-123");
        let pending = receiver
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap();
        assert_eq!(pending.code(), "code-123");

        client.set_nonblocking(true).unwrap();
        let mut byte = [0_u8; 1];
        match client.read(&mut byte) {
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {}
            Ok(read) => panic!("callback answered before finish_success (read {read} byte(s))"),
            Err(error) => panic!("unexpected read error before finish: {error}"),
        }
        client.set_nonblocking(false).unwrap();

        pending.finish_success();
        let response = read_response(&mut client);
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert!(response.contains("SourisBoard is connected"));
        assert!(response.contains("You can close this window / Return to SourisBoard"));
        assert!(response.contains("user-select: none"));
        assert!(response.contains("history.replaceState"));
        assert!(response.contains("window.close"));
        assert!(response.contains("Cache-Control: no-store"));
        assert!(response.contains("Referrer-Policy: no-referrer"));
        assert!(response.contains("Content-Security-Policy:"));
        assert!(!response.contains("code-123"));
        assert!(!response.contains("expected-state"));
        handle.join().unwrap();
    }

    #[test]
    fn error_response_includes_only_the_stable_code() {
        let listener = LoopbackListener::bind().unwrap();
        let (port, receiver, handle) = wait_in_thread(listener, "expected-state");
        let mut client = send_callback(
            port,
            "/oauth/callback?state=expected-state&code=oauth-code-secret",
        );
        let pending = receiver
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap();
        pending.finish_error("missing_client_secret");
        let response = read_response(&mut client);
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert!(response.contains("missing_client_secret"));
        assert!(response.contains("Could not connect to Google Drive"));
        assert!(response.contains("Return to SourisBoard"));
        assert!(response.contains("history.replaceState"));
        assert!(!response.contains("oauth-code-secret"));
        assert!(!response.contains("expected-state"));
        handle.join().unwrap();
    }

    #[test]
    fn branded_error_page_escapes_untrusted_codes_and_has_no_form_controls() {
        let page = branded_error_page("<script>alert('x')</script>&\"");
        assert!(!page.contains("<script>alert('x')</script>"));
        assert!(page.contains("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&amp;&quot;"));
        assert!(page.contains("user-select: none"));
        assert!(page.contains("history.replaceState"));
        assert!(page.contains("window.close"));
        assert!(!page.to_ascii_lowercase().contains("<input"));
        assert!(!page.to_ascii_lowercase().contains("contenteditable"));
    }

    #[test]
    fn loopback_flow_accepts_matching_state_and_survives_mismatch() {
        let listener = LoopbackListener::bind().unwrap();
        let redirect = listener.redirect_uri();
        let (port, receiver, handle) = wait_in_thread(listener, "expected-state");
        assert!(redirect.starts_with(&format!("http://127.0.0.1:{port}/oauth/callback")));

        let mut forged = send_callback(port, "/oauth/callback?state=wrong&code=forged");
        let forged_response = read_response(&mut forged);
        assert!(
            forged_response.starts_with("HTTP/1.1 400"),
            "{forged_response}"
        );

        let mut client = send_callback(port, "/oauth/callback?state=expected-state&code=code-456");
        let pending = receiver
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap();
        assert_eq!(
            pending.code(),
            "code-456",
            "a forged callback must not abort the flow"
        );
        pending.finish_success();
        let response = read_response(&mut client);
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        handle.join().unwrap();
    }

    #[test]
    fn loopback_flow_ignores_non_loopback_host_headers() {
        let listener = LoopbackListener::bind().unwrap();
        let (port, receiver, handle) = wait_in_thread(listener, "expected-state");
        let mut forged = send_request(
            port,
            "/oauth/callback?state=expected-state&code=forged",
            "evil.example",
        );
        let forged_response = read_response(&mut forged);
        assert!(
            forged_response.starts_with("HTTP/1.1 400"),
            "{forged_response}"
        );

        let mut client = send_callback(port, "/oauth/callback?state=expected-state&code=code-789");
        let pending = receiver
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap();
        assert_eq!(pending.code(), "code-789");
        pending.finish_success();
        let response = read_response(&mut client);
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        handle.join().unwrap();
    }

    #[test]
    fn state_comparison_and_html_escaping_are_safe() {
        assert!(constant_time_eq(b"state", b"state"));
        assert!(!constant_time_eq(b"state", b"statf"));
        assert!(!constant_time_eq(b"state", b"state-longer"));
        assert_eq!(
            escape_html("<script>&\"'"),
            "&lt;script&gt;&amp;&quot;&#39;"
        );
    }

    #[test]
    fn loopback_flow_reports_oauth_cancellation() {
        let listener = LoopbackListener::bind().unwrap();
        let (port, receiver, handle) = wait_in_thread(listener, "state");
        let mut client = send_callback(port, "/oauth/callback?state=state&error=access_denied");
        let response = read_response(&mut client);
        let error = receiver
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap_err();
        assert_eq!(error.code, OAUTH_CANCELLED);
        assert!(response.contains(OAUTH_CANCELLED));
        assert!(!response.contains("access_denied"));
        handle.join().unwrap();
    }

    #[test]
    fn loopback_flow_reports_missing_code_with_an_error_page() {
        let listener = LoopbackListener::bind().unwrap();
        let (port, receiver, handle) = wait_in_thread(listener, "state");
        let mut client = send_callback(port, "/oauth/callback?state=state");
        let response = read_response(&mut client);
        let error = receiver
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap_err();
        assert_eq!(error.code, OAUTH_CANCELLED);
        assert!(response.contains(OAUTH_CANCELLED));
        handle.join().unwrap();
    }

    fn wait_in_thread(
        listener: LoopbackListener,
        expected_state: &'static str,
    ) -> (
        u16,
        mpsc::Receiver<Result<PendingCallback, DriveFailure>>,
        std::thread::JoinHandle<()>,
    ) {
        let port = listener.port();
        let (sender, receiver) = mpsc::channel();
        let handle = std::thread::spawn(move || {
            let result = listener.wait_for_code(expected_state, Duration::from_secs(5));
            let _ = sender.send(result);
        });
        (port, receiver, handle)
    }

    fn send_callback(port: u16, target: &str) -> TcpStream {
        send_request(port, target, &format!("127.0.0.1:{port}"))
    }

    fn send_request(port: u16, target: &str, host: &str) -> TcpStream {
        for _ in 0..50 {
            match TcpStream::connect(("127.0.0.1", port)) {
                Ok(mut stream) => {
                    stream
                        .set_read_timeout(Some(Duration::from_secs(5)))
                        .unwrap();
                    let request = format!("GET {target} HTTP/1.1\r\nHost: {host}\r\n\r\n");
                    stream.write_all(request.as_bytes()).unwrap();
                    stream.flush().unwrap();
                    return stream;
                }
                Err(_) => std::thread::sleep(Duration::from_millis(20)),
            }
        }
        panic!("could not connect to the loopback listener");
    }

    fn read_response(stream: &mut TcpStream) -> String {
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn validate_browser_url_allows_only_google_https_oauth() {
        assert!(
            validate_browser_url("https://accounts.google.com/o/oauth2/v2/auth?client_id=abc")
                .is_ok()
        );
        assert!(validate_browser_url("http://accounts.google.com/o/oauth2/v2/auth").is_err());
        assert!(validate_browser_url("https://evil.example/o/oauth2/v2/auth").is_err());
        assert!(validate_browser_url("javascript:alert(1)").is_err());
        assert!(validate_browser_url("file:///etc/passwd").is_err());
        assert!(validate_browser_url("https://user@accounts.google.com/o/oauth2/v2/auth").is_err());
    }
}

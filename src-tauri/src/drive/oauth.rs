use std::io::{Read as _, Write as _};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use rand::RngExt as _;
use souris_drive::{build_authorize_url, OAuthConfig, PkcePair};
use url::Url;

use super::error::{DriveFailure, DRIVE_ERROR, OAUTH_CANCELLED};

pub(crate) const CALLBACK_PATH: &str = "/oauth/callback";
const CALLBACK_TIMEOUT: Duration = Duration::from_secs(300);
const MAX_REQUEST_BYTES: usize = 16 * 1024;

pub(crate) trait BrowserOpener: Send + Sync {
    fn open(&self, url: &str) -> Result<(), String>;
}

pub(crate) struct SystemBrowserOpener;

impl BrowserOpener for SystemBrowserOpener {
    fn open(&self, url: &str) -> Result<(), String> {
        open::that(url).map_err(|error| error.to_string())
    }
}

pub(crate) struct LoopbackListener {
    listener: TcpListener,
    port: u16,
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
    ) -> Result<String, DriveFailure> {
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
                        respond(&mut stream, 200, "Authorization was cancelled");
                        return Err(DriveFailure::new(
                            OAUTH_CANCELLED,
                            format!("Google returned an authorization error: {error}"),
                        ));
                    }
                    let Some(code) = params.code.filter(|code| !code.trim().is_empty()) else {
                        respond(&mut stream, 400, "Missing authorization code");
                        return Err(DriveFailure::new(
                            OAUTH_CANCELLED,
                            "the OAuth callback did not contain an authorization code",
                        ));
                    };
                    respond(
                        &mut stream,
                        200,
                        "SourisBoard is connected. You can close this window.",
                    );
                    return Ok(code);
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

fn respond(stream: &mut TcpStream, status: u16, message: &str) {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        _ => "Error",
    };
    let body = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>SourisBoard Drive</title></head>\
         <body><p>{}</p></body></html>",
        escape_html(message)
    );
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

#[cfg(test)]
mod tests {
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
    fn loopback_flow_accepts_matching_state_and_survives_mismatch() {
        let listener = LoopbackListener::bind().unwrap();
        let port = listener.port();
        let redirect = listener.redirect_uri();
        assert!(redirect.starts_with(&format!("http://127.0.0.1:{port}/oauth/callback")));
        let handle = std::thread::spawn(move || {
            listener.wait_for_code("expected-state", Duration::from_secs(5))
        });
        send_callback(port, "/oauth/callback?state=expected-state&code=code-123");
        assert_eq!(
            handle.join().unwrap().unwrap(),
            "code-123",
            "valid state should yield the code"
        );

        let listener = LoopbackListener::bind().unwrap();
        let port = listener.port();
        let handle = std::thread::spawn(move || {
            listener.wait_for_code("expected-state", Duration::from_secs(5))
        });
        send_callback(port, "/oauth/callback?state=wrong&code=forged");
        send_callback(port, "/oauth/callback?state=expected-state&code=code-456");
        assert_eq!(
            handle.join().unwrap().unwrap(),
            "code-456",
            "a forged callback must not abort the flow"
        );
    }

    #[test]
    fn loopback_flow_ignores_non_loopback_host_headers() {
        let listener = LoopbackListener::bind().unwrap();
        let port = listener.port();
        let handle = std::thread::spawn(move || {
            listener.wait_for_code("expected-state", Duration::from_secs(5))
        });
        send_callback_with_host(
            port,
            "/oauth/callback?state=expected-state&code=forged",
            "evil.example",
        );
        send_callback(port, "/oauth/callback?state=expected-state&code=code-789");
        assert_eq!(handle.join().unwrap().unwrap(), "code-789");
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
        let port = listener.port();
        let handle =
            std::thread::spawn(move || listener.wait_for_code("state", Duration::from_secs(5)));
        send_callback(port, "/oauth/callback?state=state&error=access_denied");
        let error = handle.join().unwrap().unwrap_err();
        assert_eq!(error.code, OAUTH_CANCELLED);
    }

    fn send_callback(port: u16, target: &str) {
        send_callback_with_host(port, target, &format!("127.0.0.1:{port}"));
    }

    fn send_callback_with_host(port: u16, target: &str, host: &str) {
        for _ in 0..50 {
            match TcpStream::connect(("127.0.0.1", port)) {
                Ok(mut stream) => {
                    let request = format!("GET {target} HTTP/1.1\r\nHost: {host}\r\n\r\n");
                    stream.write_all(request.as_bytes()).unwrap();
                    stream.flush().unwrap();
                    let mut response = String::new();
                    let _ = stream.read_to_string(&mut response);
                    return;
                }
                Err(_) => std::thread::sleep(Duration::from_millis(20)),
            }
        }
        panic!("could not connect to the loopback listener");
    }
}

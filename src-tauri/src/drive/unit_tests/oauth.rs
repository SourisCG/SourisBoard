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
        validate_browser_url("https://accounts.google.com/o/oauth2/v2/auth?client_id=abc").is_ok()
    );
    assert!(validate_browser_url("http://accounts.google.com/o/oauth2/v2/auth").is_err());
    assert!(validate_browser_url("https://evil.example/o/oauth2/v2/auth").is_err());
    assert!(validate_browser_url("javascript:alert(1)").is_err());
    assert!(validate_browser_url("file:///etc/passwd").is_err());
    assert!(validate_browser_url("https://user@accounts.google.com/o/oauth2/v2/auth").is_err());
}

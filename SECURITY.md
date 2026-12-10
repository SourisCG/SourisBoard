# Security Policy

[README](README.md) · **English** · [Español](SECURITY.es.md)

SourisBoard is in early development and has no stable release. This policy describes how to report a vulnerability, the security controls implemented today, and what still needs verification before release.

## Supported versions

| Version                         | Support status                                       |
| ------------------------------- | ---------------------------------------------------- |
| Unreleased development (`main`) | Security reports are accepted on a best-effort basis |
| Stable releases                 | None yet                                             |

There is no long-term support window, bug bounty, or guaranteed response time. Do not use development builds for sensitive production data without your own backups and risk assessment.

## Reporting a vulnerability

Please report vulnerabilities privately. Do not open a public issue with exploit details, proof-of-concept code, or affected user data.

1. Open the repository's [Security tab](https://github.com/SourisCG/SourisBoard/security).
2. Choose the private vulnerability reporting option if it is available.
3. If private reporting is unavailable, contact the maintainer [@SourisCG](https://github.com/SourisCG) on GitHub to arrange a private channel.

Include:

- A clear description of the issue and its impact.
- Steps to reproduce, with the smallest reliable example.
- Affected commit, version, or platform.
- Whether the issue requires a local attacker, a malicious vault, network access, or a third-party service.
- Sanitized logs or screenshots. Never include OAuth tokens, room keys, signing keys, client secrets, or personal note content.

We will acknowledge and investigate reports as capacity allows. Please allow time for a fix before public disclosure.

## Scope

In scope:

- The desktop application, Tauri boundary, capabilities, and CSP.
- Vault creation, reading, writing, moving, removal, and recovery.
- Notes, drawings, canvases, path handling, and recoverable deletion.
- The local search index, registry, Drive settings, and Drive manifest.
- Google Drive OAuth, token storage, selective sync, and conflict handling.
- Live collaboration, room URLs, the share page, signaling, and optional TURN.
- Repository scripts, CI workflows, and documented setup commands.
- Dependency and supply-chain issues that affect the app.

Out of scope:

- Vulnerabilities in Windows, Linux, Google Drive, Cloudflare, or other third-party services, unless SourisBoard's integration makes them exploitable.
- Social engineering and physical access to an unlocked device.
- Denial of service against a self-hosted personal setup without a realistic impact on other users.
- Reports that require modifying the user's operating system or browser.
- The security of a user's Google account or Cloudflare account outside the app's integration.

## Implemented controls

### Local data

- SourisBoard is local-first. A vault is a plain folder and is **not encrypted by the app**. Anyone with filesystem access can read it.
- The registry, search index, Drive settings, and Drive manifest live outside the vault in app-managed storage.
- The search index can contain note text. On Unix, the index directory is created with mode `0700` and the database with mode `0600` where possible.
- Atomic writes protect against partial documents, not against a compromised operating system or disk.
- Vault paths are validated as relative paths. Absolute paths, `..`, NUL bytes, Windows drive paths, alternate data stream colons, and trailing dots/spaces are rejected.
- Symlinks that resolve outside the vault are rejected for notes and documents. Vault and move operations reject symlinked markers, marker directories, content directories, and destination components.
- Deleted notes, drawings, and canvases move to `.trash/<timestamp>/...` instead of being erased.
- A corrupt registry is preserved as `vaults.json.corrupt-<timestamp>` before the app starts with an empty registry.
- Notes are normalized to UTF-8 with LF line endings. Invalid UTF-8 is replaced lossily when read and hashed consistently.
- Document JSON is validated and limited to 64 MiB before writing.

### Application boundary

- Filesystem and network operations are implemented in Rust behind Tauri commands, not in the webview.
- Tauri capabilities are scoped to the main window, dialog open, and the window controls used by the custom titlebar.
- The production CSP restricts scripts, styles, images, fonts, connections, objects, framing, and base URLs. The development CSP additionally allows local Vite and WebSocket traffic.
- The custom titlebar and window controls use Tauri APIs; browser-only development returns `not_tauri` rather than attempting privileged operations.
- Search snippets and backlink snippets escape note content. Only SourisBoard-added `<mark>` tags are rendered.
- Note and document paths are checked again at read, write, delete, and move time, not only at creation.
- A single-instance plugin focuses the existing window instead of starting a second desktop process.

### Google Drive

- OAuth uses the authorization-code flow with PKCE S256 and a random `state` value.
- The requested scope is only `https://www.googleapis.com/auth/drive.file`.
- The loopback redirect accepts only `http://127.0.0.1:<port>` or `http://localhost:<port>`, with no fragment or userinfo, and validates the state before exchanging the code.
- The app requires only a client ID. A client secret is not required, is not stored by the app, and must never be committed.
- Access and refresh tokens are stored in the OS keychain under the `sourisboard-drive` service. Token debug output is redacted.
- Tokens are refreshed when they are expired or within 60 seconds of expiry. A refresh response that omits the refresh token does not erase the existing one.
- Disconnect deletes the keychain entry but does not delete Drive files.
- Sync is selective and manual. It does not run a background daemon or scan unrelated Drive files.
- Sync uses MD5 and timestamps to detect changes. Conflicting content creates a copy instead of silently overwriting either version.
- Deletions propagate only when the surviving copy still matches the last synced base.
- Local files removed by sync move to `.trash/`; remote removals use the Drive trash.
- Transfers are limited to 64 MiB per file in memory.
- Git metadata, `.trash`, `.sourisboard`, configured cache paths, indexes, and temporary files are excluded from sync.
- Drive manifests and settings stay outside the vault.

### Live collaboration

- The room URL is `https://<domain>/r/<roomId>#<roomKey>`. The key travels in the URL fragment, not in an HTTP request path or signaling WebSocket URL.
- `y-webrtc` derives signaling encryption from the room password.
- WebRTC data channels use DTLS.
- The static share page has a strict CSP, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, and restrictive permissions. It has no analytics, accounts, cookies, or third-party HTTP integrations.
- The Worker validates room IDs, rejects non-WebSocket requests to the signaling route, validates message shape and topics, and enforces:
  - 64 KiB maximum message size.
  - 8 topics per message and per connection.
  - 32 connections per room.
  - 240 publishes per 10 seconds per connection.
  - 12-hour idle cleanup with Durable Object alarms.
- The Worker uses a SHA-256 digest of the room ID for `idFromName` and does not log signaling payloads or room keys.
- The share page and Worker must share the same origin for `wss://` signaling.

### Dependencies and releases

- `pnpm-lock.yaml` and `Cargo.lock` are committed.
- CI runs `pnpm audit --prod --audit-level=high`, a RustSec audit, and `cargo-deny check advisories bans licenses sources`.
- `deny.toml` restricts registry sources, defines the license allowlist, and fails on advisories unless explicitly ignored with a reason.
- The Rust workspace runs `cargo fmt --check`, Clippy with `-D warnings`, and `cargo test --workspace --locked`.
- CI does not build installers or sign artifacts. `bundle.active` is `false`, no updater signing key or endpoint is configured, and no release artifacts exist.
- Gitleaks is intentionally not enabled because its GitHub action requires a license secret for organization-owned repositories. Do not add secrets to the repository.

## Deferred verification and known gaps

The following security work is not complete:

- Full live validation of Google OAuth consent, token refresh, keychain behavior, selective sync, conflicts, and deletion propagation on Windows and Linux.
- Live validation of Cloudflare Pages, Worker routes, Durable Object binding, same-origin `wss://`, and abuse limits.
- TURN deployment and validation with scoped, rotatable credentials. The desktop UI does not expose TURN settings yet.
- A dedicated security review of collaboration authorization, room-key handling, revocation, moderator controls, and abuse response. There is no per-room authentication or revocation.
- Playwright end-to-end and visual regression tests for the real desktop app.
- Windows/Linux installers, code signing, notarization or equivalent, updater security, and release artifact verification.
- File watching for external edits and the corresponding index consistency review.
- Migration and recovery drills for vault markers, registries, canvases, indexes, and Drive manifests.
- A review of third-party dependency advisories and license obligations at release time.

Do not use collaboration for high-risk content until the authorization and key-handling review is complete. Do not rely on Google Drive as the only backup of important data.

## Disclosure

We prefer coordinated disclosure. We will try to confirm the issue, prepare a fix, and credit the reporter when they want credit. This project does not operate a bug bounty.

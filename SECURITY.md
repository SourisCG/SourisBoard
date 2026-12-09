# Security Policy

[README](README.md) · **English** · [Español](SECURITY.es.md)

SourisBoard is in Phase 0 and has no stable release. This policy describes how to report a vulnerability and which security properties the project is designing for.

## Supported versions

| Version                         | Support status                                       |
| ------------------------------- | ---------------------------------------------------- |
| Unreleased development (`main`) | Security reports are accepted on a best-effort basis |
| Stable releases                 | None yet                                             |

There is no long-term support window, bug bounty, or guaranteed response time. Do not use Phase 0 builds for sensitive production data.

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
- Sanitized logs or screenshots. Never include OAuth tokens, room keys, signing keys, or personal note content.

We will acknowledge and investigate reports as capacity allows. Please allow time for a fix before public disclosure.

## Scope

In scope:

- The desktop application and its Tauri boundary.
- Vault reading, writing, moving, and recovery.
- The local search index and app-managed state.
- Google Drive OAuth and sync behavior.
- Live collaboration, room URLs, signaling, share page, and optional TURN.
- Repository scripts and documented setup commands.
- Dependency and supply-chain issues that affect the app.

Out of scope:

- Vulnerabilities in Windows, Linux, Google Drive, Cloudflare, or other third-party services, unless SourisBoard's integration makes them exploitable.
- Social engineering and physical access to an unlocked device.
- Denial-of-service against a self-hosted personal setup without a realistic impact on other users.
- Reports that require modifying the user's operating system or browser.

## Security and privacy design

### Local data

- SourisBoard is local-first. A vault is a plain folder and is **not encrypted by the app**. Anyone with filesystem access can read it.
- The registry, search index, and sync state live outside the vault. The index can contain note text and must be protected like user content.
- OAuth tokens and other credentials must never be written into a vault. Secure storage design is not finalized.
- Atomic writes protect against partial documents, not against a compromised operating system or disk.

### Application boundary

- Filesystem and network operations belong in Rust behind Tauri commands, not in the webview.
- The Tauri host must validate paths and commands instead of trusting frontend input.
- Markdown, Excalidraw files, canvas JSON, and imported assets must be treated as untrusted content. HTML rendering and previews require sanitization.
- Path traversal, symlink handling, and permission errors need explicit review in vault and move operations.

### Google Drive

- The planned OAuth flow uses PKCE and the `drive.file` scope.
- `drive.file` limits access to files the app creates or the user explicitly opens with it. It is not a general Drive permission.
- A desktop OAuth client must not embed a client secret.
- Sync must be selective, and users must be able to understand what is uploaded.
- Never commit OAuth client secrets, refresh tokens, or test-account credentials.

### Live collaboration

- The planned room URL is `https://<domain>/r/<roomId>#<roomKey>`. The key is carried in the URL fragment.
- The static share page and signaling service are planned for Cloudflare Pages and a Worker/Durable Object.
- Signaling and TURN introduce network metadata. Treat room links as sensitive and do not post them publicly.
- Room-key handling, authorization, encryption claims, and abuse controls still require a security review. Do not use collaboration for sensitive content until that review is complete.

### Dependencies and releases

- Keep `pnpm-lock.yaml` and Cargo lock data under review.
- Do not add dependencies without a clear need.
- Release artifacts must be built from reviewed source.
- Code-signing private keys, Cloudflare secrets, TURN credentials, and OAuth credentials must stay outside the repository.

## Deferred setup and security requirements

The following are not configured yet and must be handled before release:

- HTTPS domain for room links and the share page.
- Cloudflare Pages, Worker, Durable Object, and secret storage.
- Google Cloud OAuth project, consent screen, desktop client, and redirect handling.
- Optional TURN service with scoped, rotatable credentials.
- Windows/Linux code-signing certificates and secure release keys.
- A documented collaboration key and authorization design.

Use placeholders in documentation until real values exist. Never commit production identifiers or secrets.

## Disclosure

We prefer coordinated disclosure. We will try to confirm the issue, prepare a fix, and credit the reporter when they want credit. This project does not operate a bug bounty.

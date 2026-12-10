# Changelog

All notable changes to SourisBoard are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project intends to use [Semantic Versioning](https://semver.org/) once releases exist.

No version has been released yet. The `Unreleased` section tracks the current development state and may change without notice.

## [Unreleased]

### Added

- Tauri 2 desktop host and React/TypeScript app shell with a custom titlebar, CSS Modules, Radix primitives, light/dark themes, and English/Spanish UI.
- Vault lifecycle: create, open, detect, move, remove from registry, close, startup restore, external registry, corrupt-registry preservation, and verified cross-filesystem moves.
- Markdown notes with Milkdown Crepe, optional folders, safe slug filenames, autosave, hash conflict detection, recoverable deletion, and keyboard shortcuts.
- SQLite FTS5 search outside the vault with accent-insensitive matching, escaped snippets, backlinks, tags, aliases, and headings.
- Excalidraw drawings stored as `.excalidraw` files, with autosave, JSON validation, conflict detection, and trash.
- React Flow canvases stored as `.canvas.json` files, with note/drawing cards, connections, selection deletion, and opening linked documents.
- Live drawing collaboration: `@souris/collab` room and Yjs/WebRTC session package, Excalidraw binding, presence and follow mode, desktop create/join dialog, room URLs and codes, and a static share page.
- Cloudflare Worker and Durable Object signaling service with the y-webrtc protocol, room hashing, connection and rate limits, idle cleanup, and protocol tests.
- Google Drive integration: OAuth PKCE loopback with `drive.file`, OS keychain token storage, token refresh, selective two-way sync, Drive workspace, conflict copies, keep-local/keep-remote/keep-both resolution, and conservative deletion propagation.
- Drive sync manifest and settings stored outside the vault, with excluded Git, cache, trash, index, and temporary paths.
- Bilingual documentation set: README, user guide, getting started, architecture, development, testing, collaboration, Google Drive, roadmap, contributing, security, and changelog.
- CI jobs for web (Ubuntu and Windows), share, Worker, Rust formatting/Clippy/tests, JavaScript audit, RustSec audit, and cargo-deny policy checks.
- `deny.toml` dependency policy for advisories, bans, licenses, and sources.
- Frontend, Rust, host, Worker, property, snapshot, and HTTP-mock tests; i18n and documentation parity scripts.

### Changed

- The desktop app is now runnable from source with `pnpm tauri dev`; the frontend is wired to the Tauri command bridge.
- The vault sidebar now supports switching, creating, opening, moving, removing, and closing vaults.
- Notes, drawings, and canvases use atomic writes and conflict-aware autosave instead of direct file replacement.
- Documentation now reflects the implemented stack, manual Google Cloud and Cloudflare setup, current test counts, and pending release work.

### Fixed

- Note and drawing edits are saved before switching sections or closing the window where possible.
- Content conflicts are surfaced instead of silently overwriting files changed on disk.
- Vault and document paths reject traversal, unsafe symlinks, and invalid platform path segments.
- Corrupt registries are preserved rather than discarded.
- Dependency hardening for Rust and JavaScript packages, including the removal of previously known advisory findings.

### Security

- Added OAuth PKCE S256, state validation, loopback-only redirects, keychain token storage, and token redaction for Google Drive.
- Added path and symlink protections for vaults, notes, drawings, canvases, and moves.
- Added CSP and Tauri capability restrictions.
- Added collaboration room-key handling in the URL fragment and y-webrtc signaling encryption.
- Added Worker message, topic, connection, rate, and idle limits.
- Added CI dependency audits and cargo-deny policy checks.
- Installers, code signing, updater signing, live Google/Cloudflare/TURN validation, and end-to-end security review remain pending.

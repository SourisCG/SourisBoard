# Changelog

All notable changes to SourisBoard are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project intends to use [Semantic Versioning](https://semver.org/) once releases exist.

The latest release is `1.1.0` (2026-12-14). The `Unreleased` section tracks changes after that release.

## [Unreleased]

## [1.1.0] - 2026-12-14

### Added

- Compact VS Code-style Google Drive sync indicator (`↻ 0↓ 1↑`) in the title bar with a quick menu for **Sync (Pull & Push)**, **Pull from Drive**, **Push to Drive**, **Check changes**, and **Open Google Drive**, backed by silent read-only background previews (on vault open, periodically while visible, after sync, and debounced after local edits) plus Command Palette actions.
- Explicit **Pull**, **Push**, **Check**, and **Sync** controls in the Google Drive workspace with a pending changes list, per-file download, and a clear note explaining the safe conflict-copy rule.
- Remote Google Drive vault discovery under `My Drive / SourisBoard` with a **Bring to this device** import dialog letting users choose the default `Documents/SourisBoard/<VaultName>` location or pick a custom folder.
- Automatic reload of Notes, Drawings, and Canvases (and search index refresh for downloaded `.md` files) when Google Drive pulls files.
- Delete action in Drawings and Canvases list panels (context menu, row actions menu, and `Delete` key when focused in the list).
- VS Code-style keyboard shortcuts:
  - File explorers (Notes, Drawings, Canvases): `Ctrl+C`/`Ctrl+X`/`Ctrl+V` to copy, cut, and paste items between folders, plus `Delete` on focused items or folders.
  - Canvases: `Ctrl+C`/`Ctrl+X`/`Ctrl+V`, `Ctrl+D` (duplicate), `Ctrl+A` (select all), and `Ctrl+N` (new canvas).
  - Notes editor: `Alt+ArrowUp`/`Alt+ArrowDown` (move block), `Ctrl+Shift+K` (delete block), and `Ctrl+D` (duplicate block).
  - Drawings: `Ctrl+S` (save) and `Ctrl+N` (new drawing).
  - Global navigation: `Ctrl+Shift+P` (Command Palette with `ArrowUp`/`ArrowDown` navigation), `Ctrl+,` (Settings), `Ctrl+Shift+E` (toggle active list panel), and `Ctrl+1`–`Ctrl+6` (switch sections).

### Changed

- Refactored `src-tauri/src/drive/` so `mod.rs` only declares submodules and re-exports `DriveManager`, separating DTOs/events (`dto.rs`), `DriveManager` (`manager.rs`), and Tauri commands (`commands.rs`).
- Fixed duplicate keyboard listener in `App.tsx` so `Ctrl+\` toggles the sidebar reliably alongside all new VS Code-style shortcuts.

### Removed

- Removed planned macOS build mentions from documentation and release workflow notices.

## [1.0.0] - 2026-12-13

### Added

- Per-vault Google Drive sync confirmation and dedicated `My Drive / SourisBoard / <VaultName>` folders so vaults never mix in Drive.
- VSCode-style collapsible folder trees, nested subfolders, and drag-and-drop organization across Notes, Drawings, and Canvases.
- Fedora COPR packaging (`packaging/fedora/sourisboard.spec`, desktop entry, AppStream metadata, and `.copr/Makefile`).
- Linux native file explorer portal support (`GTK_USE_PORTAL=1`) and GPU-accelerated Wayland compositing.
- Security hardening for asset base64 size limits, Google OAuth browser URL validation, HTTPS-only external video embeds, and sandboxed video iframes.
- Drive settings can use the built-in OAuth client or a custom client ID and secret. Custom credentials are stored together in the OS keychain and neither value is shown again after saving.
- Organized Vaults menu (`VaultsDialog`) in the onboarding screen, title bar, and sidebar: search, Recent/A-Z sort, scrollable list for many vaults, and removal from the registry.
- VSCode-style root handling in Notes, Drawings, and Canvases: create at the root, move files to the root or between folders via drag-and-drop, context menu, or move dialog.
- COPR source build now fails closed on SHA-256 mismatch or missing checksums; OpenStreetMap tiles are requested with `no-referrer`; personal contact data removed from packaging metadata.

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

- Streamlined the Onboarding screen by removing generic marketing copy and keeping concise functional summaries and vault actions.
- Major performance improvements across Notes, Drawings, Canvases, background vault watcher, and the `share` collaboration web app (editor instance reuse, keep-alive workspaces, zero-allocation scene diffing, incremental Yjs sync, and reduced awareness re-renders).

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

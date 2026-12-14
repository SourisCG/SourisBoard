# Changelog

All notable changes to SourisBoard are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

The latest published release is `1.2.0` (2026-12-14). The `Unreleased` section tracks changes after that release.

## [Unreleased]

## [1.2.0] - 2026-12-14

### Added

- **App hooks:** Extracted `useAppDriveSync` and `useAppShortcuts` into `src/app/` to keep root shell orchestration concise and modular.

### Changed

- **Rust architecture:** Split large single-file modules into focused folder modules with clean `mod.rs` declarations (`src-tauri/src/drive/sync/`, `crates/souris-core/src/documents/`, `crates/souris-core/src/index/`, `crates/souris-core/src/markdown/`, `crates/souris-drive/src/drive/`).
- **Rust unit tests:** Extracted all inline `#[cfg(test)] mod tests` blocks out of production source files into dedicated `unit_tests/` files across `crates/` and `src-tauri/`.
- **Frontend architecture:** Organized `src/features/notes/`, `src/features/drawings/`, `src/features/canvas/`, and `src/features/drive/` into clear `api/`, `components/`, `dialogs/`, `editor/`, `hooks/`, `lib/`, and `markdown/` directories, and moved `TextNodeChangeContext` into `CanvasNodeContext.ts` to eliminate the last ESLint warning.
- **Frontend & package unit tests:** Moved all unit tests and setup helpers out of `src/`, `packages/collab/src/`, and `share/src/` into `tests/unit/`, `tests/setup/`, `packages/collab/tests/`, and `share/tests/`.
- **Lint & dependencies:** Expanded ESLint coverage to `packages/collab`, `infra/cloudflare`, and `vite.config.ts`, removed unused imports and the unused `nanoid` dependency, and updated compatible minor/patch JavaScript and Rust dependencies (`Cargo.lock` and `pnpm-lock.yaml`).
- **Collaboration:** Always uses the built-in default collaboration server (`https://sourisboard.souriscg.dev`, or `VITE_COLLAB_BASE_URL` at build time) and ignores any legacy custom server overrides.

### Removed

- **Settings:** Removed the manual **Collaboration server** URL input from the Settings dialog while keeping **Collaboration identity** (display name and color).
- **Tooling:** Removed the nightly Playwright visual regression workflow (`.github/workflows/visual-nightly.yml`), baseline screenshots (`tests/visual/`), and `test:visual` scripts.

## [1.1.0] - 2026-12-14

### Added

- **Title Bar Drive indicator:** Compact VS Code-style sync indicator (`0↓ 1↑`) in the title bar with a quick menu for **Sync (Pull & Push)**, **Pull from Drive**, **Push to Drive**, **Check changes**, and **Open Google Drive**, backed by silent read-only background previews and Command Palette actions.
- **Google Drive controls:** Explicit **Pull**, **Push**, **Check**, and **Sync** buttons with a pending changes list, per-file download, and a clear explanation of the safe conflict-copy rule.
- **Remote vault import:** Discovery of existing vaults under `My Drive / SourisBoard` with a **Bring to this device** dialog to choose `Documents/SourisBoard/<VaultName>` or a custom folder.
- **Workspace auto-refresh:** Automatic reload of Notes, Drawings, and Canvases (plus search index refresh for downloaded `.md` files) when Google Drive pulls changes.
- **Board deletion:** Delete action in Drawings and Canvases list panels (context menu, row actions menu, and `Delete` key when focused in the list).
- **VS Code-style keyboard shortcuts:**
  - File explorers (Notes, Drawings, Canvases): `Ctrl+C`/`Ctrl+X`/`Ctrl+V` to copy, cut, and paste items between folders, plus `Delete` on focused items or folders.
  - Canvases: `Ctrl+C`/`Ctrl+X`/`Ctrl+V`, `Ctrl+D` (duplicate), `Ctrl+A` (select all), and `Ctrl+N` (new canvas).
  - Notes editor: `Alt+ArrowUp`/`Alt+ArrowDown` (move block), `Ctrl+Shift+K` (delete block), and `Ctrl+D` (duplicate block).
  - Drawings: `Ctrl+S` (save) and `Ctrl+N` (new drawing).
  - Global navigation: `Ctrl+Shift+P` (Command Palette with `ArrowUp`/`ArrowDown`), `Ctrl+,` (Settings), `Ctrl+Shift+E` (toggle active list panel), and `Ctrl+1`–`Ctrl+6` (switch sections).

### Changed

- **Drive backend structure:** Refactored `src-tauri/src/drive/` so `mod.rs` only declares submodules and re-exports `DriveManager`, separating DTOs/events (`dto.rs`), `DriveManager` (`manager.rs`), and Tauri commands (`commands.rs`).
- **Keyboard handling:** Fixed duplicate keyboard listener in `App.tsx` so `Ctrl+\` toggles the sidebar reliably alongside all new shortcuts.

### Removed

- **Documentation & release notices:** Removed planned macOS build mentions.

## [1.0.0] - 2026-12-13

### Added

- **Desktop shell & vault lifecycle:** Tauri 2 host and React/TypeScript shell with custom title bar, CSS Modules, Radix primitives, light/dark themes, English/Spanish UI, Linux native file portal (`GTK_USE_PORTAL=1`), GPU-accelerated Wayland compositing, organized `VaultsDialog` (search, Recent/A-Z sort, registry removal), startup restore, external registry with corrupt-registry preservation, and verified cross-filesystem vault moves.
- **Markdown notes & local search:** Milkdown Crepe editor with GitHub tables, code blocks, blockquotes, Mermaid diagrams, GeoJSON map previews, image/video uploads, HTTPS-only YouTube/Vimeo embeds, Excalidraw references, recoverable deletion, and an external SQLite FTS5 index with accent-insensitive search, escaped snippets, backlinks, tags, aliases, and link graph.
- **Drawings & canvases:** Excalidraw `.excalidraw` drawings and React Flow `.canvas.json` boards with note/drawing cards, connections, VS Code-style collapsible folder trees, nested subfolders, drag-and-drop organization, and root-level document moves.
- **Live drawing collaboration:** `@souris/collab` Yjs/WebRTC session package, desktop create/join dialog, static `share` web app, and Cloudflare Worker + Durable Object signaling service.
- **Google Drive integration:** OAuth PKCE loopback (`drive.file`), OS keychain token storage and refresh, built-in or custom OAuth client credentials, per-vault sync confirmation, dedicated `My Drive / SourisBoard / <VaultName>` folders, selective two-way sync, conflict copies with keep-local/keep-remote/keep-both resolution, and conservative deletion propagation.
- **Packaging, CI & documentation:** Fedora COPR packaging (`sourisboard.spec`, desktop entry, AppStream metadata, `.copr/Makefile` with SHA-256 verification), CI checks (web, share, Worker, Rust, JS/Rust security audits, `cargo-deny`), unit/integration/property/HTTP-mock/Playwright tests, i18n/docs parity checks, and bilingual documentation.

### Changed

- **Onboarding & performance:** Streamlined Onboarding screen and improved performance across Notes, Drawings, Canvases, background vault watcher, and `share` (editor reuse, keep-alive workspaces, zero-allocation scene diffing, incremental Yjs sync).
- **Persistence safety:** Notes, drawings, and canvases use atomic writes and conflict-aware autosave instead of direct file replacement.

### Fixed

- **Data integrity:** Unsaved note and drawing edits flush before switching sections or closing the window where possible; content conflicts surface instead of silently overwriting files; vault and document paths reject traversal and unsafe symlinks; corrupt registries are preserved.

### Security

- **Hardening:** OAuth PKCE S256 with loopback-only redirects, strict `https://accounts.google.com` OAuth URL validation, keychain token storage, CSP and Tauri capability restrictions, base64 asset size limits, sandboxed HTTPS video embeds, `no-referrer` OpenStreetMap tiles, room keys kept in URL fragments with encrypted y-webrtc signaling, and Worker message/connection/rate limits.

[Unreleased]: https://github.com/SourisCG/SourisBoard/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/SourisCG/SourisBoard/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/SourisCG/SourisBoard/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/SourisCG/SourisBoard/releases/tag/v1.0.0

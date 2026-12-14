# SourisBoard

SourisBoard is a local-first knowledge and whiteboard desktop app for Windows and Linux, built with Tauri 2. Notes, drawings, and canvases live in a plain folder that you own. The app adds Markdown editing, local search, optional Google Drive backup, and live drawing collaboration.

**English** · [Español](README.es.md)

> **Status: v1.0.0 released.** Linux AppImage, deb, and rpm builds plus a Windows NSIS installer are published on [GitHub Releases](https://github.com/SourisCG/SourisBoard/releases/tag/v1.0.0), with Fedora COPR packaging available. Builds are still unsigned: there is no code signing, notarization, or automatic updater yet. Do not treat unsigned builds as your only backup or use them for sensitive data without your own backups.

## Install

- **GitHub Releases:** download the AppImage, `.deb`, `.rpm`, or Windows `.exe` from the [v1.0.0 release](https://github.com/SourisCG/SourisBoard/releases/tag/v1.0.0).
- **Fedora COPR:** `sudo dnf copr enable souriscg/sourisboard && sudo dnf install sourisboard`. See [packaging/fedora/README.md](packaging/fedora/README.md) for the COPR setup details.

## Features

| Area          | What exists today                                                                                                                                                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vaults        | Create, open, switch, move, remove, and close vaults. The Vaults menu supports search, Recent/A-Z sorting, and a scrollable list for many vaults. Startup restores the last opened vault.                                                |
| Notes         | Milkdown Crepe Markdown editor with GitHub-style tables, code blocks, blockquotes, Mermaid diagrams, GeoJSON map previews, image/video uploads, YouTube/Vimeo embeds, and Excalidraw references. Autosave, conflict detection, manual save, and recoverable deletion. |
| Folders       | VS Code-style collapsible folder trees with nested subfolders, create/rename/delete, drag-and-drop organization, and moving documents back to the root across Notes, Drawings, and Canvases.                                             |
| Search        | Local SQLite FTS5 index outside the vault, accent-insensitive search, safe highlighted snippets, backlinks, tags, and a link graph.                                                                                                     |
| Drawings      | Excalidraw editor for `.excalidraw` scenes with autosave, conflict detection, and recoverable deletion.                                                                                                                                  |
| Canvases      | React Flow board for `.canvas.json` files with note and drawing cards, connections, selection, text nodes, and autosave.                                                                                                                |
| Collections   | Favorites and tag collection screens with note navigation and empty/error states.                                                                                                                                                       |
| Collaboration | Yjs documents over WebRTC (`y-webrtc`), room URLs and codes, desktop create/join UI, a static share page, and Cloudflare Worker/Durable Object encrypted signaling.                                                                     |
| Google Drive  | OAuth PKCE loopback with the `drive.file` scope, OS keychain tokens, per-vault sync confirmation, dedicated `SourisBoard/<VaultName>` folders, selective two-way sync, conflict copies, and a Drive workspace.                           |
| Desktop shell | Custom titlebar, Tauri 2 host, Rust command boundary, Radix primitives, CSS Modules, design tokens, native file dialogs through the Linux portal, and GPU-accelerated Wayland compositing.                                               |
| Packaging     | GitHub Releases build unsigned AppImage, deb, rpm, and NSIS `.exe` artifacts with smoke tests and SHA-256 checksums. Fedora COPR packaging includes an AppStream metainfo file. Code signing and updater support are pending.            |
| Quality       | 601 frontend tests, 506 Rust tests, and 46 Worker protocol tests, plus Playwright end-to-end, accessibility, and visual regression suites. CI covers web, share, Worker, Rust, dependency policy, and security audits.                   |

## Not yet done

- Code signing, notarization or platform-equivalent signing, an automatic updater, and release channels.
- A macOS build.
- Full live validation of Google Drive, Cloudflare deployment, and TURN on restrictive networks.
- TURN settings in the desktop UI and deployment documentation with scoped, rotatable credentials.
- Reproducible release artifacts, backup/recovery drills, and a migration strategy for vault, registry, canvas, and index formats.
- Expanded trash browsing/restore and further keyboard and accessibility polish.

The [release workflow](.github/workflows/release.yml) runs only on `workflow_dispatch`, builds unsigned desktop artifacts, and publishes them to a GitHub Release for the requested tag. `v1.0.0` is the current public release.

## Quick start

Prerequisites:

- Windows 10/11 or Linux.
- Node.js 20 or newer and pnpm.
- Rust stable.
- Tauri 2 system dependencies: WebView2 and MSVC build tools on Windows, or the WebKitGTK/GTK development packages on Linux. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
pnpm tauri dev
```

Expected: Vite starts on `http://localhost:1420/` and a SourisBoard desktop window opens. The first Rust build can take several minutes.

`pnpm dev` starts only the browser development server. Vault, note, drawing, canvas, Drive, and collaboration features require the Tauri desktop host. See [Getting started](docs/en/getting-started.md) for the full setup and troubleshooting guide.

## Manual setup

Two optional features require accounts and configuration outside the repository:

- [Live collaboration](docs/en/collaboration.md): a Cloudflare Worker with static assets and a Durable Object, a custom domain, and optional TURN.
- [Google Drive](docs/en/google-drive.md): a Google Cloud project, the Drive API, an OAuth consent screen, and a Desktop app OAuth client.

No production domain, client ID, TURN credential, or signing key belongs in the repository.

### Custom Google OAuth client

Official release and COPR packages use the built-in OAuth configuration from the release binary. To use your own Google Cloud Desktop client, open **Drive → Advanced → Use my own OAuth client** and enter both the client ID and client secret. The secret is stored in the OS keychain, and neither value is shown again after saving. Changing the OAuth client disconnects the current Google account.

## Architecture summary

```text
Tauri webview (React + TypeScript + CSS Modules + Radix)
  notes, drawings, canvases, Drive workspace, settings
        │ Tauri commands and events
Rust backend (src-tauri, souris-core, souris-drive)
  vault and note files, FTS5 index, OAuth, sync, keychain
        │                         │
  Vault folder             App config/data directories
  portable user files      registry, index, Drive manifest

Collaboration:
  desktop or share page ── Yjs/y-webrtc ── WebRTC peers
            └── wss signaling ── Cloudflare Worker/Durable Object
```

- The webview owns presentation and UI state.
- Rust owns filesystem and network operations behind Tauri commands.
- A vault contains only portable content and `.sourisboard/vault.json`.
- The registry, search index, Drive settings, and sync manifest live outside the vault.
- The collaboration share page and signaling service are separate from the vault.

See [Architecture](docs/en/architecture.md) for commands, data models, and flows.

## Vault format

```text
my-vault/
  .sourisboard/
    vault.json
  notes/
    *.md
  drawings/
    *.excalidraw
  canvases/
    *.canvas.json
  assets/
  .trash/
```

- `.sourisboard/vault.json` is the marker that identifies the folder as a vault. It stores a stable UUID, the vault name, and format version `1`.
- Notes are Markdown files. New notes start with an `# H1` title.
- Drawings are Excalidraw JSON scenes.
- Canvases are SourisBoard JSON documents with `nodes` and `edges`.
- Deleted notes, drawings, and canvases move into `.trash/<timestamp>/...` instead of being erased.
- The SQLite index, registry, Drive settings, and Drive manifest are app-managed state and never live inside the vault.

## Documentation

| English                                       | Español                                      |
| --------------------------------------------- | -------------------------------------------- |
| [Getting started](docs/en/getting-started.md) | [Primeros pasos](docs/es/getting-started.md) |
| [User guide](docs/en/user-guide.md)           | [Guía de usuario](docs/es/user-guide.md)     |
| [Architecture](docs/en/architecture.md)       | [Arquitectura](docs/es/architecture.md)      |
| [Development](docs/en/development.md)         | [Desarrollo](docs/es/development.md)         |
| [Testing](docs/en/testing.md)                 | [Pruebas](docs/es/testing.md)                |
| [Collaboration](docs/en/collaboration.md)     | [Colaboración](docs/es/collaboration.md)     |
| [Google Drive](docs/en/google-drive.md)       | [Google Drive](docs/es/google-drive.md)      |
| [Roadmap](docs/en/roadmap.md)                 | [Hoja de ruta](docs/es/roadmap.md)           |
| [Contributing](CONTRIBUTING.md)               | [Contribuir](CONTRIBUTING.es.md)             |
| [Security](SECURITY.md)                       | [Seguridad](SECURITY.es.md)                  |
| [Changelog](CHANGELOG.md)                     | [Registro de cambios](CHANGELOG.es.md)       |

Documentation is maintained in matching English/Spanish pairs. If you change one language, update the other in the same pull request. Run `pnpm docs:check` before opening a pull request.

## Development checks

Run from the repository root:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
pnpm i18n:check
pnpm docs:check
```

Additional checks:

```bash
pnpm --dir share build
pnpm --dir infra/cloudflare typecheck
pnpm --dir infra/cloudflare test
pnpm test:e2e
pnpm test:a11y
pnpm test:visual
cargo fmt --all -- --check
```

At the time of the `v1.0.0` release, the suites contain 601 frontend tests in 55 files, 506 Rust tests in the workspace, and 46 Worker protocol tests. Playwright adds 14 end-to-end tests (the collaboration test is skipped without a relay), 10 accessibility tests, and 10 visual regression tests. Update these numbers when the suites change. See [Testing](docs/en/testing.md) for the strategy and current limitations.

## Security and privacy

- SourisBoard is local-first. A vault is not encrypted by the app, so anyone with filesystem access can read it.
- The search index and Drive manifest can contain note text or file names. Protect the app configuration and data directories like user content.
- Google Drive tokens are stored in the OS keychain, not in a vault. `drive.file` grants access only to files the app creates or the user explicitly opens with it.
- Room keys travel in the URL fragment (`#...`) and are used as the `y-webrtc` room password. Treat room links as sensitive capability URLs.
- JavaScript and Rust dependency audits are clean. Security hardening covers Drive sync aborts and transfer limits, collaboration link validation, Worker abuse limits, asset size validation, OAuth browser URL checks, sandboxed video iframes, and `no-referrer` map tiles.
- Release builds are currently unsigned. Verify downloads against `SHA256SUMS.txt` from the GitHub Release and use your own backups.
- No analytics or telemetry are included.
- To report a vulnerability, follow [SECURITY.md](SECURITY.md). Do not open a public issue with exploit details.

## License

SourisBoard is licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE).

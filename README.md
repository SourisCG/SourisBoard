# SourisBoard

SourisBoard is a local-first knowledge and whiteboard desktop app for Windows and Linux, built with Tauri 2. Notes, drawings, and canvases live in a plain folder that you own. The app adds Markdown editing, local search, optional Google Drive backup, and live drawing collaboration.

**English** · [Español](README.es.md)

> **Status: early development.** The features below are implemented in the repository and covered by automated tests where applicable. A manual release workflow can build unsigned AppImage, deb, and NSIS artifacts, but there is no code signing, automatic updater, or public release yet. Do not treat development or unsigned builds as a production backup or use them for sensitive data without your own backups.

## Features

| Area          | What exists today                                                                                                                                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vaults        | Create a vault in the default location or a chosen folder, open an existing vault, switch between recent vaults, move a vault, remove it from the registry, and close it. Startup restores the last opened vault. |
| Notes         | Milkdown Crepe Markdown editor, autosave, conflict detection, manual save, recoverable deletion, English/Spanish UI, and light/dark themes.                                                                       |
| Search        | Local SQLite FTS5 index outside the vault, accent-insensitive search, safe highlighted snippets, backlinks, and tags.                                                                                             |
| Drawings      | Excalidraw editor for `.excalidraw` scenes, autosave, conflict detection, and recoverable deletion.                                                                                                               |
| Canvases      | React Flow board for `.canvas.json` files with note and drawing cards, connections, selection, and autosave.                                                                                                      |
| Collaboration | Yjs documents over WebRTC (`y-webrtc`), room URLs, desktop create/join UI, a static share page, and Cloudflare Worker/Durable Object signaling.                                                                   |
| Google Drive  | OAuth PKCE loopback flow with the `drive.file` scope, OS keychain token storage, selective two-way sync, conflict copies, and a Drive workspace.                                                                  |
| Desktop shell | Custom titlebar, Tauri 2 host, Rust command boundary, Radix primitives, CSS Modules, and design tokens.                                                                                                           |
| Packaging     | A manual release workflow builds unsigned AppImage, deb, rpm, and NSIS `.exe` artifacts with smoke tests, SHA-256 checksums, and GitHub Release publishing. Code signing and updater support are pending. |
| Quality       | Frontend, Rust, and Worker tests; i18n and documentation parity checks; CI for web, share, Worker, Rust, dependency policy, and security audits.                                                                  |

## Not yet done

- Code signing, notarization or platform-equivalent signing, an updater, and a public release.
- Playwright end-to-end tests and visual regression tests.
- Embedding Excalidraw drawings inside notes.
- A graph view.
- Full live validation of Google Drive, Cloudflare deployment, and TURN.
- Note rename/move, file watching for external edits, and completed Favorites/Tags collection screens.

The manual [release workflow](.github/workflows/release.yml) runs only on `workflow_dispatch`, builds unsigned desktop artifacts, and publishes them to a GitHub Release for the requested tag. Favorites and Tags appear in the sidebar, but those collection screens are placeholders; tags are available in the note side panel.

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
cargo fmt --all -- --check
```

At the time of this update, the suites contain 367 passing frontend tests plus 1 expected failure in 34 files, 352 Rust tests in the workspace, and 22 Worker protocol tests. Update these numbers when the suites change. See [Testing](docs/en/testing.md) for the strategy and current limitations.

## Security and privacy

- SourisBoard is local-first. A vault is not encrypted by the app, so anyone with filesystem access can read it.
- The search index and Drive manifest can contain note text or file names. Protect the app configuration and data directories like user content.
- Google Drive tokens are stored in the OS keychain, not in a vault. `drive.file` grants access only to files the app creates or the user explicitly opens with it.
- Room keys travel in the URL fragment (`#...`) and are used as the `y-webrtc` room password. Treat room links as sensitive capability URLs.
- JavaScript and Rust dependency audits are clean, and security hardening covers Drive sync aborts and transfer limits, collaboration link validation, and Worker abuse limits.
- No analytics or telemetry are included.
- To report a vulnerability, follow [SECURITY.md](SECURITY.md). Do not open a public issue with exploit details.

## License

SourisBoard is licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE).
